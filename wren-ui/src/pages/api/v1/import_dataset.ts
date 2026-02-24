import { NextApiRequest, NextApiResponse } from 'next';
import { Pool } from 'pg';
import * as zlib from 'zlib';

export const config = {
  api: {
    // Base64 encoded Excel files can be a few MB. Increase the limit.
    bodyParser: { sizeLimit: '25mb' },
  },
};

type ImportRequest = {
  fileName: string;
  fileBase64: string;
  schema?: string;
  tableName?: string;
};

type ParsedTable = {
  headers: string[];
  rows: string[][];
};

type Preview = {
  headers: string[];
  rows: string[][];
  truncated: boolean;
  totalRows: number;
  totalCols: number;
};

const DEFAULT_SCHEMA = 'uploads';

const pool = new Pool({
  host: process.env.UPLOADS_PGHOST || 'postgres',
  port: Number(process.env.UPLOADS_PGPORT || 5432),
  database: process.env.UPLOADS_PGDATABASE || 'demo',
  user: process.env.UPLOADS_PGUSER || 'demo',
  password: process.env.UPLOADS_PGPASSWORD || 'demo',
});

// Postgres supports unicode identifiers when quoted.
// Keep Cyrillic/latin letters and numbers to preserve Russian headers.
const safeIdent = (name: string) =>
  (name || '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '_')
    // keep letters/numbers from any language + underscore
    .replace(/[^\p{L}\p{N}_]/gu, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);

const quoteIdent = (ident: string) => `"${String(ident).replace(/"/g, '""')}"`;

// Some PostgreSQL utility statements (e.g. COMMENT ON) require a string literal in grammar,
// and do NOT accept bind parameters like $1. So we must inline a safely-escaped literal.
const quoteLiteral = (val: string | null | undefined) => {
  if (val === null || val === undefined) return 'NULL';
  return `'${String(val).replace(/'/g, "''")}'`;
};

const decodeXml = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

// -------------------------
// CSV parser (simple, supports quotes)
// -------------------------
const detectDelimiter = (line: string) => {
  const candidates: Array<{ d: string; c: number }> = [
    { d: ',', c: (line.match(/,/g) || []).length },
    { d: ';', c: (line.match(/;/g) || []).length },
    { d: '\t', c: (line.match(/\t/g) || []).length },
  ];
  candidates.sort((a, b) => b.c - a.c);
  return candidates[0].c > 0 ? candidates[0].d : ',';
};

const parseCsvText = (text: string): ParsedTable => {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n').filter((l) => l.trim().length > 0);
  if (!lines.length) return { headers: [], rows: [] };
  const delimiter = detectDelimiter(lines[0]);

  const parseLine = (line: string) => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
        continue;
      }
      if (!inQuotes && ch === delimiter) {
        out.push(cur);
        cur = '';
        continue;
      }
      cur += ch;
    }
    out.push(cur);
    return out.map((v) => v.trim());
  };

  const headers = parseLine(lines[0]);
  const rows = lines.slice(1).map(parseLine);
  return { headers, rows };
};

// -------------------------
// Minimal ZIP reader (only what we need for XLSX)
// -------------------------
const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;

const findEOCD = (buf: Buffer) => {
  const maxBack = Math.min(buf.length, 22 + 0xffff);
  for (let i = buf.length - 22; i >= buf.length - maxBack; i--) {
    if (i < 0) break;
    if (buf.readUInt32LE(i) === EOCD_SIG) return i;
  }
  return -1;
};

const readZipEntries = (buf: Buffer) => {
  const eocdOffset = findEOCD(buf);
  if (eocdOffset < 0) throw new Error('Invalid XLSX (zip): EOCD not found');
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  let ptr = cdOffset;
  const entries: Array<{
    name: string;
    method: number;
    compSize: number;
    uncompSize: number;
    localOffset: number;
  }> = [];

  const end = cdOffset + cdSize;
  while (ptr < end) {
    const sig = buf.readUInt32LE(ptr);
    if (sig !== CEN_SIG) break;
    const method = buf.readUInt16LE(ptr + 10);
    const compSize = buf.readUInt32LE(ptr + 20);
    const uncompSize = buf.readUInt32LE(ptr + 24);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const localOffset = buf.readUInt32LE(ptr + 42);
    const name = buf.slice(ptr + 46, ptr + 46 + nameLen).toString('utf8');
    entries.push({ name, method, compSize, uncompSize, localOffset });
    ptr += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
};

const extractZipFile = (buf: Buffer, entry: any) => {
  const lo = entry.localOffset;
  if (buf.readUInt32LE(lo) !== LOC_SIG) throw new Error('Invalid zip: bad local header');
  const nameLen = buf.readUInt16LE(lo + 26);
  const extraLen = buf.readUInt16LE(lo + 28);
  const dataStart = lo + 30 + nameLen + extraLen;
  const comp = buf.slice(dataStart, dataStart + entry.compSize);
  if (entry.method === 0) return comp;
  if (entry.method === 8) return zlib.inflateRawSync(comp);
  throw new Error(`Unsupported zip compression method: ${entry.method}`);
};

// -------------------------
// XLSX parser (first worksheet only)
// -------------------------
const colToIndex = (letters: string) => {
  let n = 0;
  for (let i = 0; i < letters.length; i++) {
    n = n * 26 + (letters.charCodeAt(i) - 64);
  }
  return n - 1;
};

const parseXlsx = (xlsx: Buffer): ParsedTable => {
  const entries = readZipEntries(xlsx);
  const byName = new Map(entries.map((e) => [e.name, e]));

  const sharedStringsXml = byName.has('xl/sharedStrings.xml')
    ? extractZipFile(xlsx, byName.get('xl/sharedStrings.xml'))
        .toString('utf8')
    : '';
  const sharedStrings: string[] = [];
  if (sharedStringsXml) {
    const re = /<t[^>]*>([\s\S]*?)<\/t>/g;
    let m;
    while ((m = re.exec(sharedStringsXml))) sharedStrings.push(decodeXml(m[1]));
  }

  // try sheet1 first; if missing, pick the first worksheet entry
  let sheetEntry = byName.get('xl/worksheets/sheet1.xml');
  if (!sheetEntry) {
    const first = entries.find((e) => e.name.startsWith('xl/worksheets/sheet') && e.name.endsWith('.xml'));
    if (first) sheetEntry = first;
  }
  if (!sheetEntry) throw new Error('XLSX: worksheet not found');

  const sheetXml = extractZipFile(xlsx, sheetEntry).toString('utf8');
  const cellRe = /<c[^>]*r="([A-Z]+)(\d+)"([^>]*)>([\s\S]*?)<\/c>/g;
  const vRe = /<v[^>]*>([\s\S]*?)<\/v>/;
  const inlineRe = /<is>[\s\S]*?<t[^>]*>([\s\S]*?)<\/t>[\s\S]*?<\/is>/;

  const rowsMap = new Map<number, Map<number, string>>();
  let maxCol = 0;

  let m;
  while ((m = cellRe.exec(sheetXml))) {
    const colLetters = m[1];
    const rowNum = Number(m[2]);
    const attrs = m[3] || '';
    const inner = m[4] || '';
    const colIdx = colToIndex(colLetters);
    maxCol = Math.max(maxCol, colIdx);

    const tMatch = attrs.match(/t="([^"]+)"/);
    const cellType = tMatch ? tMatch[1] : '';

    let raw = '';
    if (cellType === 'inlineStr') {
      const im = inlineRe.exec(inner);
      raw = im ? decodeXml(im[1]) : '';
    } else {
      const vm = vRe.exec(inner);
      raw = vm ? vm[1] : '';
      if (cellType === 's') {
        const idx = Number(raw);
        raw = Number.isFinite(idx) ? sharedStrings[idx] ?? '' : '';
      }
    }

    if (!rowsMap.has(rowNum)) rowsMap.set(rowNum, new Map());
    rowsMap.get(rowNum).set(colIdx, raw);
  }

  const rowNums = Array.from(rowsMap.keys()).sort((a, b) => a - b);
  if (!rowNums.length) return { headers: [], rows: [] };

  const rowToArray = (r: Map<number, string>) => {
    const arr = new Array(maxCol + 1).fill('');
    for (const [c, v] of r.entries()) arr[c] = v;
    return arr;
  };

  const headerArr = rowToArray(rowsMap.get(rowNums[0]));
  const rows = rowNums.slice(1).map((rn) => rowToArray(rowsMap.get(rn)));
  return { headers: headerArr.map((h) => String(h || '').trim()), rows };
};

// -------------------------
// Type inference & insert
// -------------------------
const inferType = (vals: string[]) => {
  const v = vals.filter((x) => x !== null && x !== undefined && String(x).trim() !== '').slice(0, 2000);
  if (!v.length) return 'TEXT';

  const isInt = v.every((x) => /^-?\d+$/.test(String(x).trim()));
  if (isInt) return 'BIGINT';

  const isNum = v.every((x) => /^-?\d+(\.\d+)?$/.test(String(x).trim()));
  if (isNum) return 'NUMERIC';

  const isBool = v.every((x) => {
    const s = String(x).trim().toLowerCase();
    return s === 'true' || s === 'false' || s === '0' || s === '1' || s === 'yes' || s === 'no';
  });
  if (isBool) return 'BOOLEAN';

  const isDate = v.every((x) => /^\d{4}-\d{2}-\d{2}$/.test(String(x).trim()));
  if (isDate) return 'DATE';

  const isTs = v.every((x) =>
    /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/.test(String(x).trim()),
  );
  if (isTs) return 'TIMESTAMPTZ';

  return 'TEXT';
};

const normalizeHeaders = (headers: string[]) => {
  const used = new Set<string>();
  return headers.map((h, idx) => {
    const base = safeIdent(h) || `col_${idx + 1}`;
    let name = base;
    let i = 2;
    while (used.has(name) || name.length === 0) {
      name = `${base}_${i++}`;
    }
    used.add(name);
    return name;
  });
};

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  try {
    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Method not allowed' });
    }

    const { fileName, fileBase64, schema, tableName } = req.body as ImportRequest;
    if (!fileName || !fileBase64) {
      return res.status(400).json({ error: 'fileName and fileBase64 are required' });
    }

    const buf = Buffer.from(fileBase64, 'base64');
    if (buf.length === 0) {
      return res.status(400).json({ error: 'Empty file' });
    }
    if (buf.length > 20 * 1024 * 1024) {
      return res.status(413).json({ error: 'File too large (max 20MB)' });
    }

    const ext = (fileName.split('.').pop() || '').toLowerCase();

    const PREVIEW_MAX_ROWS = 30;
    const PREVIEW_MAX_COLS = 25;

    let parsed: ParsedTable;
    if (ext === 'csv' || ext === 'tsv' || ext === 'txt') {
      parsed = parseCsvText(buf.toString('utf8'));
    } else if (ext === 'xlsx' || ext === 'xlsm') {
      parsed = parseXlsx(buf);
    } else if (ext === 'xls') {
      return res.status(400).json({
        error:
          'Формат .xls не поддерживается. Откройте файл в Excel и сохраните как .xlsx (или .xlsm).',
      });
    } else {
      return res.status(400).json({ error: 'Unsupported file type. Use .csv or .xlsx' });
    }

    if (!parsed.headers.length) {
      return res.status(400).json({ error: 'Could not detect a header row in the file' });
    }

    // Limit rows to keep demo responsive
    const rows = parsed.rows.slice(0, 50000);
    const colNames = normalizeHeaders(parsed.headers);

    const preview: Preview = {
      headers: parsed.headers.slice(0, PREVIEW_MAX_COLS),
      rows: rows
        .slice(0, PREVIEW_MAX_ROWS)
        .map((r) => (r || []).slice(0, PREVIEW_MAX_COLS)),
      truncated:
        rows.length > PREVIEW_MAX_ROWS || parsed.headers.length > PREVIEW_MAX_COLS,
      totalRows: rows.length,
      totalCols: parsed.headers.length,
    };

    const finalSchema = safeIdent(schema || DEFAULT_SCHEMA) || DEFAULT_SCHEMA;
    const baseTable = safeIdent(tableName || fileName.replace(/\.[^/.]+$/, '')) || 'upload';
    const suffix = Date.now().toString(36);
    const finalTable = `${baseTable}_${suffix}`.slice(0, 63);

    // Infer types
    const cols = colNames.map((c, idx) => {
      const sample = rows.map((r) => (r?.[idx] ?? '').toString());
      return { name: c, type: inferType(sample) };
    });

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`CREATE SCHEMA IF NOT EXISTS ${quoteIdent(finalSchema)};`);

      const createSql = `CREATE TABLE ${quoteIdent(finalSchema)}.${quoteIdent(finalTable)} (\n` +
        cols.map((c) => `  ${quoteIdent(c.name)} ${c.type}`).join(',\n') +
        `\n);`;
      await client.query(createSql);

      // IMPORTANT: COMMENT ON does not accept bind params like $1 in many PostgreSQL versions.
      // Inline safely-escaped string literal instead.
      await client.query(
        `COMMENT ON TABLE ${quoteIdent(finalSchema)}.${quoteIdent(finalTable)} IS ${quoteLiteral(
          `Uploaded from ${fileName} via UI import.`,
        )};`,
      );
      for (let i = 0; i < cols.length; i++) {
        await client.query(
          `COMMENT ON COLUMN ${quoteIdent(finalSchema)}.${quoteIdent(finalTable)}.${quoteIdent(
            cols[i].name,
          )} IS ${quoteLiteral(`Original header: ${parsed.headers[i] || cols[i].name}`)};`,
        );
      }

      // Insert in batches
      const batchSize = 500;
      const colList = cols.map((c) => quoteIdent(c.name)).join(',');

      const castValue = (val: string, t: string) => {
        const s = val === null || val === undefined ? '' : String(val).trim();
        if (s === '') return null;
        if (t === 'BIGINT') {
          const n = Number.parseInt(s, 10);
          return Number.isFinite(n) ? n : null;
        }
        if (t === 'NUMERIC') {
          const normalized = s.includes('.') ? s : s.replace(',', '.');
          const n = Number.parseFloat(normalized);
          return Number.isFinite(n) ? n : null;
        }
        if (t === 'BOOLEAN') {
          const l = s.toLowerCase();
          return l === 'true' || l === '1' || l === 'yes';
        }
        return s;
      };

      let inserted = 0;
      for (let off = 0; off < rows.length; off += batchSize) {
        const chunk = rows.slice(off, off + batchSize);
        if (!chunk.length) break;

        const values: any[] = [];
        const placeholders: string[] = [];
        for (let r = 0; r < chunk.length; r++) {
          const row = chunk[r] || [];
          const rowPlaceholders: string[] = [];
          for (let c = 0; c < cols.length; c++) {
            values.push(castValue((row[c] ?? '').toString(), cols[c].type));
            rowPlaceholders.push(`$${values.length}`);
          }
          placeholders.push(`(${rowPlaceholders.join(',')})`);
        }

        const insertSql = `INSERT INTO ${quoteIdent(finalSchema)}.${quoteIdent(finalTable)} (${colList}) VALUES ${placeholders.join(',')};`;
        await client.query(insertSql, values);
        inserted += chunk.length;
      }

      await client.query('COMMIT');

      return res.status(200).json({
        schema: finalSchema,
        table: finalTable,
        rowCount: inserted,
        columns: cols,
        preview,
        note: 'Table created in Postgres. Refresh your connection/modeling to see it.',
      });
    } catch (e: any) {
      await client.query('ROLLBACK');
      return res.status(500).json({ error: e?.message || 'Import failed' });
    } finally {
      client.release();
    }
  } catch (e: any) {
    return res.status(500).json({ error: e?.message || 'Import failed' });
  }
}
