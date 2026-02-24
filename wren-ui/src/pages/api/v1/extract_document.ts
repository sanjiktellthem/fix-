import { NextApiRequest, NextApiResponse } from 'next';
import * as zlib from 'zlib';

export const config = {
  api: {
    // Base64 encoded files can be a few MB. Increase the limit.
    bodyParser: { sizeLimit: '25mb' },
  },
};

type ExtractRequest = {
  fileName: string;
  fileBase64: string;
};

// -------------------------
// Minimal ZIP reader (used for DOCX)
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
  if (eocdOffset < 0) throw new Error('Invalid DOCX (zip): EOCD not found');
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

const decodeXml = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

const extractDocxText = (docx: Buffer) => {
  const entries = readZipEntries(docx);
  const byName = new Map(entries.map((e) => [e.name, e]));

  const main = byName.get('word/document.xml');
  if (!main) throw new Error('DOCX: word/document.xml not found');

  let xml = extractZipFile(docx, main).toString('utf8');
  // add paragraph/line breaks so text is readable
  xml = xml
    .replace(/<w:br\s*\/?\s*>/g, '\n')
    .replace(/<w:tab\s*\/?\s*>/g, '\t')
    .replace(/<\/w:p>/g, '\n');

  const re = /<w:t[^>]*>([\s\S]*?)<\/w:t>/g;
  const chunks: string[] = [];
  let m;
  while ((m = re.exec(xml))) {
    chunks.push(decodeXml(m[1] || ''));
  }
  return chunks.join('');
};

// -------------------------
// PDF best-effort extraction (works on some text PDFs; not OCR)
// -------------------------
const decodePdfString = (s: string) => {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    const n = s[i + 1] || '';
    if (n === 'n') {
      out += '\n';
      i++;
    } else if (n === 'r') {
      out += '\r';
      i++;
    } else if (n === 't') {
      out += '\t';
      i++;
    } else if (n === 'b') {
      out += '\b';
      i++;
    } else if (n === 'f') {
      out += '\f';
      i++;
    } else if (/[0-7]/.test(n)) {
      // octal escape \ddd
      const oct = (s.slice(i + 1, i + 4).match(/^[0-7]{1,3}/) || [''])[0];
      if (oct) {
        out += String.fromCharCode(parseInt(oct, 8));
        i += oct.length;
      }
    } else {
      out += n;
      i++;
    }
  }
  return out;
};

const extractPdfTextBestEffort = (pdf: Buffer) => {
  const str = pdf.toString('latin1');
  const texts: string[] = [];

  // strings followed by Tj
  const tj = /\(((?:\\.|[^\\()])*)\)\s*Tj/g;
  let m;
  while ((m = tj.exec(str))) {
    texts.push(decodePdfString(m[1] || ''));
  }

  // arrays followed by TJ
  const tjArr = /\[((?:\s*\((?:\\.|[^\\()])*\)\s*[-\d.]+\s*)+)]\s*TJ/g;
  while ((m = tjArr.exec(str))) {
    const inner = m[1] || '';
    const innerRe = /\(((?:\\.|[^\\()])*)\)/g;
    let mm;
    while ((mm = innerRe.exec(inner))) {
      texts.push(decodePdfString(mm[1] || ''));
    }
  }

  const joined = texts
    .join(' ')
    .replace(/\s+\n\s+/g, '\n')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return joined;
};

const clampText = (text: string, maxChars: number) => {
  const normalized = (text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (normalized.length <= maxChars) {
    return { text: normalized, truncated: false };
  }
  return {
    text: normalized.slice(0, maxChars) + '\n\n[...текст обрезан...]',
    truncated: true,
  };
};

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  try {
    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Method not allowed' });
    }

    const { fileName, fileBase64 } = req.body as ExtractRequest;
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

    let rawText = '';
    let meta: Record<string, any> = {};

    if (ext === 'txt' || ext === 'md') {
      rawText = buf.toString('utf8');
    } else if (ext === 'docx') {
      rawText = extractDocxText(buf);
    } else if (ext === 'pdf') {
      rawText = extractPdfTextBestEffort(buf);
      meta = { note: 'PDF: best-effort text extraction (not OCR).' };
    } else if (ext === 'xls') {
      return res.status(400).json({
        error:
          'Формат .xls не поддерживается. Откройте файл в Excel и сохраните как .xlsx (или .xlsm).',
      });
    } else {
      return res.status(400).json({
        error: 'Unsupported file type. Use .pdf, .docx, .txt or .md',
      });
    }

    if (!rawText || rawText.trim().length === 0) {
      return res.status(400).json({
        error:
          'Не удалось извлечь текст из файла. Если это PDF, возможно он сканированный/сжатый — попробуйте сохранить в .docx или .txt.',
      });
    }

    const MAX_CHARS = 120_000;
    const { text, truncated } = clampText(rawText, MAX_CHARS);
    const words = text
      .replace(/\s+/g, ' ')
      .trim()
      .split(' ')
      .filter(Boolean).length;

    return res.status(200).json({
      text,
      truncated,
      charCount: text.length,
      wordCount: words,
      meta,
    });
  } catch (e: any) {
    return res.status(500).json({ error: e?.message || 'Extract failed' });
  }
}
