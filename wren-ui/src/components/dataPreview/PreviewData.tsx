import { memo, useMemo } from 'react';
import { Alert, Typography, Button, Space, Tooltip } from 'antd';
import { ApolloError } from '@apollo/client';
import styled from 'styled-components';
import { getColumnTypeIcon } from '@/utils/columnType';
import PreviewDataContent from '@/components/dataPreview/PreviewDataContent';
import { parseGraphQLError } from '@/utils/errorHandler';

const { Text } = Typography;

const StyledCell = styled.div`
  position: relative;

  .copy-icon {
    position: absolute;
    top: 50%;
    right: 0;
    transform: translateY(-50%);
    opacity: 0;
    transition: opacity 0.3s;
  }

  .ant-typography-copy {
    margin: -4px;
  }

  &:hover .copy-icon {
    opacity: 1;
  }
`;

const ColumnTitle = memo((props: { name: string; type: any }) => {
  const { name, type } = props;
  const columnTypeIcon = getColumnTypeIcon({ type }, { title: type });

  return (
    <>
      {columnTypeIcon}
      <Text title={name} className="ml-1">
        {name}
      </Text>
    </>
  );
});

const ColumnContext = memo(
  (props: { text: string; rawText?: string; copyable: boolean }) => {
    const { text, rawText, copyable } = props;
    const copyText = rawText ?? text;
    return (
      <StyledCell className="text-truncate">
        <span title={text} className="text text-container">
          {text}
        </span>
        {copyable && (
          <Button size="small" className="copy-icon">
            <Text copyable={{ text: copyText, tooltips: false }} className="gray-8" />
          </Button>
        )}
      </StyledCell>
    );
  },
);

const isNumeric = (t?: string) =>
  /(int|numeric|decimal|float|double|real)/i.test(t || '');

const isBoolean = (t?: string) => /(bool)/i.test(t || '');

const formatValue = (name: string, type: string, value: any) => {
  if (value === null || value === undefined || value === '') return '—';

  // Booleans
  if (typeof value === 'boolean' || isBoolean(type)) {
    const v = value === true || value === 'true' || value === 1 || value === '1';
    return v ? 'Да' : 'Нет';
  }

  const nLike = isNumeric(type) || typeof value === 'number';
  const key = (name || '').toLowerCase();
  const isKzt =
    key.includes('kzt') ||
    /(сумма|доход|остаток|лимит|зарплат|выручк)/i.test(name || '');
  const isPct =
    key.includes('%') ||
    /(проц|percent|rate)/i.test(name || '');

  if (nLike) {
    const num = typeof value === 'number' ? value : Number(String(value).replace(',', '.'));
    if (!Number.isFinite(num)) return String(value);

    if (isPct) {
      const pct = new Intl.NumberFormat('ru-RU', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(num);
      return `${pct}%`;
    }

    const fmt = new Intl.NumberFormat('ru-RU', {
      maximumFractionDigits: 0,
    }).format(num);
    return isKzt ? `${fmt} ₸` : fmt;
  }

  return String(value);
};

const getPreviewColumns = (cols, { copyable }) =>
  cols.map(({ name, type }: Record<string, any>) => {
    return {
      dataIndex: name,
      titleText: name,
      key: name,
      ellipsis: true,
      title: <ColumnTitle name={name} type={type} />,
      render: (v) => {
        const display = formatValue(name, type, v);
        const raw = v === null || v === undefined ? '' : String(v);
        return <ColumnContext text={display} rawText={raw} copyable={copyable} />;
      },
      onCell: () => ({ style: { lineHeight: '24px' } }),
    };
  });

interface Props {
  previewData?: {
    data: Array<Array<any>>;
    columns: Array<{
      name: string;
      type: string;
    }>;
  };
  loading: boolean;
  error?: ApolloError;
  locale?: { emptyText: React.ReactNode };
  copyable?: boolean;
  fileName?: string;
}

const sanitizeFileName = (name: string) =>
  (name || 'result')
    .replace(/\s+/g, '_')
    .replace(/[^a-zA-Z0-9_\-]/g, '')
    .slice(0, 64) || 'result';

const downloadBlob = (blob: Blob, fileName: string) => {
  if (typeof window === 'undefined') return;
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(url);
};

const escapeCsv = (v: any) => {
  const s = v === null || v === undefined ? '' : String(v);
  if (/["]|,|\n|\r/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
};

const buildCsv = (columns, data: Array<any[]>) => {
  const header = columns.map((c) => escapeCsv(c.name)).join(',');
  const rows = (data || []).map((r) => r.map(escapeCsv).join(','));
  // add BOM so Excel opens UTF-8 correctly
  return `\ufeff${[header, ...rows].join('\n')}`;
};

const buildHtmlTable = (columns, data: Array<any[]>, title: string) => {
  const th = columns
    .map((c) => `<th style="border:1px solid #ddd;padding:6px;text-align:left;">${String(c.name)}</th>`)
    .join('');
  const body = (data || [])
    .map(
      (r) =>
        `<tr>${r
          .map(
            (cell) =>
              `<td style="border:1px solid #ddd;padding:6px;">${cell === null || cell === undefined ? '' : String(cell)}</td>`,
          )
          .join('')}</tr>`,
    )
    .join('');
  return `<!doctype html><html><head><meta charset="utf-8" /><title>${title}</title></head><body><h3 style="font-family:system-ui, -apple-system, Segoe UI, Roboto, sans-serif;">${title}</h3><table style="border-collapse:collapse;font-family:system-ui, -apple-system, Segoe UI, Roboto, sans-serif;font-size:12px;">${`<thead><tr>${th}</tr></thead>`}<tbody>${body}</tbody></table></body></html>`;
};

export default function PreviewData(props: Props) {
  const {
    previewData,
    loading,
    error,
    locale,
    copyable = true,
    fileName = 'result',
  } = props;

  const columns = useMemo(
    () =>
      previewData?.columns &&
      getPreviewColumns(previewData.columns, { copyable }),
    [previewData?.columns, copyable],
  );

  const hasErrorMessage = error && error.message;
  if (!loading && hasErrorMessage) {
    const { message, shortMessage } = parseGraphQLError(error);

    return (
      <Alert
        message={shortMessage}
        description={message}
        type="error"
        showIcon
      />
    );
  }

  const baseName = sanitizeFileName(fileName);
  const canExport =
    !!previewData?.columns?.length && !!previewData?.data?.length && !loading;

  const onDownloadCsv = () => {
    const csv = buildCsv(previewData?.columns || [], previewData?.data || []);
    downloadBlob(
      new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      `${baseName}.csv`,
    );
  };

  const onDownloadExcel = () => {
    const html = buildHtmlTable(
      previewData?.columns || [],
      previewData?.data || [],
      baseName,
    );
    downloadBlob(
      new Blob([html], { type: 'application/vnd.ms-excel;charset=utf-8' }),
      `${baseName}.xls`,
    );
  };

  const onDownloadPdf = () => {
    if (typeof window === 'undefined') return;
    const html = buildHtmlTable(
      previewData?.columns || [],
      previewData?.data || [],
      baseName,
    );
    const w = window.open('', '_blank');
    if (!w) return;
    w.document.open();
    w.document.write(html);
    w.document.close();
    w.focus();
    // Opens native print dialog; user can choose "Save as PDF".
    setTimeout(() => w.print(), 300);
  };

  return (
    <div>
      <div className="d-flex justify-space-between align-center mb-2">
        <Text className="gray-7 text-sm">
          {previewData?.data?.length || 0} строк (предпросмотр)
        </Text>
        <Space size="small">
          <Tooltip title="Скачать предпросмотр в CSV">
            <Button size="small" onClick={onDownloadCsv} disabled={!canExport}>
              CSV
            </Button>
          </Tooltip>
          <Tooltip title="Скачать предпросмотр в Excel (.xls)">
            <Button
              size="small"
              onClick={onDownloadExcel}
              disabled={!canExport}
            >
              Excel
            </Button>
          </Tooltip>
          <Tooltip title="Откроет окно печати (выберите «Сохранить как PDF»)">
            <Button size="small" onClick={onDownloadPdf} disabled={!canExport}>
              PDF
            </Button>
          </Tooltip>
        </Space>
      </div>

      <PreviewDataContent
        columns={columns}
        data={previewData?.data || []}
        loading={loading}
        locale={locale}
      />
    </div>
  );
}
