import { useEffect, useRef, useState } from 'react';
import { Input, Button, message, Tooltip } from 'antd';
import styled from 'styled-components';
import { attachLoading } from '@/utils/helper';
import PaperClipOutlined from '@ant-design/icons/PaperClipOutlined';
import CloseCircleOutlined from '@ant-design/icons/CloseCircleOutlined';

const PromptButton = styled(Button)`
  min-width: 72px;
  height: 40px;
  border-radius: 10px;
  font-weight: 600;
  padding: 0 18px;
`;

const PromptRow = styled.div`
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;

  .prompt-textarea {
    flex: 1;
  }

  .prompt-textarea textarea {
    min-height: 40px !important;
    padding: 10px 12px;
    border-radius: 12px;
    line-height: 20px;
  }

  .prompt-icon-btn {
    width: 44px;
    height: 40px;
    border-radius: 10px;
  }
`;

interface Props {
  question: string;
  isProcessing: boolean;
  onAsk: (value: string) => Promise<void>;
  inputProps: {
    placeholder?: string;
  };
}

export default function PromptInput(props: Props) {
  const { onAsk, isProcessing, question, inputProps } = props;
  const $promptInput = useRef<HTMLTextAreaElement>(null);
  const $fileInput = useRef<HTMLInputElement>(null);
  const [inputValue, setInputValue] = useState('');
  const [innerLoading, setInnerLoading] = useState(false);
  const [uploading, setUploading] = useState(false);

  type Attachment = {
    name: string;
    kind: 'table' | 'document';
    context: string; // compact text appended to the prompt
    createdAt: number;
  };

  const [attachments, setAttachments] = useState<Attachment[]>([]);

  useEffect(() => {
    if (question) setInputValue(question);
  }, [question]);

  useEffect(() => {
    if (!isProcessing) {
      $promptInput.current?.focus();
      setInputValue('');
    }
  }, [isProcessing]);

  const syncInputValue = (event) => {
    setInputValue(event.target.value);
  };

  const handleAsk = () => {
    const trimmedValue = inputValue.trim();
    if (!trimmedValue) return;

    const attachmentBlock = attachments.length
      ? `\n\n---\nВНИМАНИЕ: ниже содержимое прикреплённых файлов (используй это как источник).\n${attachments
          .map((a) => a.context)
          .join('\n\n')}`
      : '';

    const startAsking = attachLoading(onAsk, setInnerLoading);
    startAsking(trimmedValue + attachmentBlock);
  };

  const inputEnter = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.shiftKey) return;
    event.preventDefault();
    handleAsk();
  };

  const isDisabled = innerLoading || isProcessing || uploading;

  const buildMarkdownTable = (
    headers: string[],
    rows: string[][],
    maxCellChars = 60,
  ) => {
    const esc = (v: any) =>
      String(v ?? '')
        .replace(/\|/g, '\\|')
        .replace(/\n/g, ' ')
        .slice(0, maxCellChars);
    const h = headers.map(esc);
    const head = `| ${h.join(' | ')} |`;
    const sep = `| ${h.map(() => '---').join(' | ')} |`;
    const body = rows
      .map((r) => `| ${(r || []).map(esc).join(' | ')} |`)
      .join('\n');
    return [head, sep, body].filter(Boolean).join('\n');
  };

  const arrayBufferToBase64 = (ab: ArrayBuffer) => {
    const bytes = new Uint8Array(ab);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  };

  const handleAttachClick = () => {
    if (isDisabled || uploading) return;
    $fileInput.current?.click();
  };

  const handleFileSelected = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    // reset so selecting the same file twice still triggers onChange
    event.target.value = '';
    if (!file) return;

    const ext = (file.name.split('.').pop() || '').toLowerCase();

    // We support:
    // - tables: csv/tsv/xlsx/xlsm
    // - documents: pdf/docx/txt/md
    if (ext === 'xls') {
      message.error('Формат .xls не поддерживается. Сохраните как .xlsx или .xlsm');
      return;
    }
    const isTable = ['csv', 'tsv', 'xlsx', 'xlsm'].includes(ext);
    const isDoc = ['pdf', 'docx', 'txt', 'md'].includes(ext);
    if (!isTable && !isDoc) {
      message.error('Поддерживаемые файлы: .csv, .tsv, .xlsx, .xlsm, .pdf, .docx, .txt, .md');
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      message.error('Файл слишком большой (макс. 20 МБ)');
      return;
    }

    try {
      setUploading(true);

      const ab = await file.arrayBuffer();
      const fileBase64 = arrayBufferToBase64(ab);

      // TABLE FLOW: import into Postgres + attach compact preview for the AI
      if (isTable) {
        const key = 'import-dataset';
        message.loading({ key, content: 'Импортирую таблицу...', duration: 0 });

        const resp = await fetch('/api/v1/import_dataset', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileName: file.name, fileBase64 }),
        });
        const payload = await resp.json();
        if (!resp.ok) {
          throw new Error(payload?.error || 'Импорт не удался');
        }

        const fullName = `${payload.schema}.${payload.table}`;
        message.success({
          key,
          content: `Импортировано: ${fullName} (${payload.rowCount} строк). Файл прикреплён — задавайте вопросы.`,
        });

        const cols = Array.isArray(payload.columns)
          ? payload.columns
              .slice(0, 60)
              .map((c) => `${c.name} (${c.type})`)
              .join(', ')
          : '';

        const preview = payload?.preview;
        const previewTable =
          preview?.headers?.length && preview?.rows?.length
            ? buildMarkdownTable(preview.headers, preview.rows.slice(0, 20))
            : '';

        const fileContext = `### Файл (таблица): ${file.name}\nТаблица в Postgres: ${fullName}\nВсего строк: ${payload.rowCount}\nКолонки: ${cols || '(не удалось получить)'}\n\nПревью первых строк (может быть обрезано):\n${previewTable || '(превью недоступно)'}`;
        setAttachments((prev) => {
          const next = [{ name: file.name, kind: 'table' as const, context: fileContext, createdAt: Date.now() }];
          // keep the latest 3 attachments, newest first
          return [...next, ...prev.filter((p) => p.name !== file.name)].slice(0, 3);
        });

        // Auto-run a helpful analysis prompt so the AI immediately works with the uploaded file.
        const autoPrompt = `Я прикрепил файл ${file.name}.\n\n1) Кратко опиши, что за данные.\n2) Проверь, есть ли пропуски/аномалии в превью.\n3) Предложи 5 полезных вопросов к этим данным.\n4) Если данных достаточно — дай 2-3 идеи для графиков/дашборда.`;
        const startAsking = attachLoading(onAsk, setInnerLoading);
        await startAsking(autoPrompt + `\n\n` + fileContext);
        setTimeout(() => $promptInput.current?.focus(), 50);
        return;
      }

      // DOCUMENT FLOW: extract text and attach to the AI
      if (isDoc) {
        const key = 'extract-document';
        message.loading({ key, content: 'Читаю документ...', duration: 0 });

        const resp = await fetch('/api/v1/extract_document', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileName: file.name, fileBase64 }),
        });
        const payload = await resp.json();
        if (!resp.ok) {
          throw new Error(payload?.error || 'Не удалось прочитать документ');
        }

        const text: string = payload?.text || '';
        const truncated = Boolean(payload?.truncated);
        const meta = payload?.meta;
        message.success({
          key,
          content: `Документ прочитан: ${file.name}${truncated ? ' (обрезано)' : ''}. Файл прикреплён — задавайте вопросы.`,
        });

        const snippet = text.length > 20_000 ? text.slice(0, 20_000) + '\n\n[...обрезано для чата...]' : text;
        const fileContext = `### Файл (документ): ${file.name}\nИзвлечённый текст${truncated ? ' (частично, документ большой)' : ''}:\n\n<<<FILE_TEXT\n${snippet}\nFILE_TEXT>>>\n\nМетаданные: ${meta ? JSON.stringify(meta).slice(0, 800) : '—'}`;

        setAttachments((prev) => {
          const next = [{ name: file.name, kind: 'document' as const, context: fileContext, createdAt: Date.now() }];
          return [...next, ...prev.filter((p) => p.name !== file.name)].slice(0, 3);
        });

        const autoPrompt = `Я прикрепил документ ${file.name}.\n\n1) Сделай краткое резюме (5-10 пунктов).\n2) Выпиши ключевые факты/цифры/имена, если они есть.\n3) Предложи 5 вопросов, которые можно задать по этому документу.`;
        const startAsking = attachLoading(onAsk, setInnerLoading);
        await startAsking(autoPrompt + `\n\n` + fileContext);
        setTimeout(() => $promptInput.current?.focus(), 50);
        return;
      }

    } catch (e: any) {
      message.error(e?.message || 'Не удалось обработать файл');
    } finally {
      setUploading(false);
    }
  };

  const clearAttachments = () => {
    setAttachments([]);
    message.info('Прикреплённые файлы удалены из контекста.');
  };

  return (
    <PromptRow>
      <Input.TextArea
        ref={$promptInput}
        className="prompt-textarea"
        // disable grammarly
        data-gramm="false"
        size="large"
        autoSize
        value={inputValue}
        onInput={syncInputValue}
        onPressEnter={inputEnter}
        disabled={isDisabled}
        {...inputProps}
      />
      <input
        ref={$fileInput}
        type="file"
        accept=".csv,.tsv,.xlsx,.xlsm,.pdf,.docx,.txt,.md"
        style={{ display: 'none' }}
        onChange={handleFileSelected}
      />
      {attachments.length > 0 && (
        <Tooltip title="Очистить прикреплённые файлы">
          <Button
            size="large"
            className="prompt-icon-btn"
            icon={<CloseCircleOutlined />}
            onClick={clearAttachments}
            disabled={isDisabled}
          />
        </Tooltip>
      )}
      <Tooltip
        title={
          attachments.length
            ? `Прикреплено: ${attachments.map((a) => a.name).join(', ')}`
            : 'Прикрепить файл (таблица/документ)'
        }
      >
        <Button
          size="large"
          className="prompt-icon-btn"
          icon={<PaperClipOutlined />}
          onClick={handleAttachClick}
          disabled={isDisabled}
          loading={uploading}
        />
      </Tooltip>
      <PromptButton
        type="primary"
        size="large"
        onClick={handleAsk}
        disabled={isDisabled}
      >
        Спросить
      </PromptButton>
    </PromptRow>
  );
}
