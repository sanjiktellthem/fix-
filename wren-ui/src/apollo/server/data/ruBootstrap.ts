import { ChartType } from '@server/models/adaptor';

// 1) Default instruction (RU) to bias the assistant toward SQL + charts, not “how-to” answers.
export const DEFAULT_RU_INSTRUCTION = `
Ты — senior BI-аналитик и data engineer. Отвечай строго на русском.

Главная цель: по любому запросу про данные — СРАЗУ генерируй корректный SQL (PostgreSQL) и выводи результат.
Не отвечай инструкциями «как сделать» и не проси уточнений, если можно получить ответ через SQL.

Правила:
1) Если запрос подразумевает расчёт/выборку — всегда возвращай SQL.
2) Если не уверен в названиях схем/таблиц/колонок — сначала используй information_schema, затем корректируй SQL.
3) Используй схему bank и русские витрины:
   - bank.v_клиенты (клиенты)
   - bank.v_кредиты (кредиты)
   - bank.v_депозиты (депозиты)
   - bank.v_транзакции (транзакции)
4) Для вывода ВСЕГДА используй русские названия колонок (алиасы в кавычках), чтобы таблицы/графики были понятны человеку.
5) Денежные значения — KZT, округляй до целых при агрегации (AVG/SUM), для процентов — 2 знака.
6) Если в запросе есть слова «дашборд/виджеты/KPI» — сформируй набор из 4 компактных блоков (несколько графиков):
   - KPI (несколько показателей)
   - Разрез/сравнение
   - ТОП-10
   - Распределение

Никаких рассуждений о процессе. Делай результат.
`.trim();

// 2) Seed Question→SQL pairs (RU) to stabilize schema discovery + common dashboards.
export const DEFAULT_RU_SQL_PAIRS: Array<{ question: string; sql: string }> = [
  {
    question: 'Покажи все схемы в базе данных',
    sql: `SELECT schema_name AS "Схема"\nFROM information_schema.schemata\nORDER BY 1;`,
  },
  {
    question: 'Покажи таблицы и представления в схеме bank',
    sql: `SELECT table_schema AS "Схема", table_name AS "Объект", table_type AS "Тип"\nFROM information_schema.tables\nWHERE table_schema = 'bank'\nORDER BY table_type DESC, table_name;`,
  },
  {
    question: 'Покажи колонки представления bank.v_клиенты',
    sql: `SELECT\n  column_name AS "Колонка",\n  data_type AS "Тип",\n  is_nullable AS "NULL?",\n  ordinal_position AS "№"\nFROM information_schema.columns\nWHERE table_schema='bank' AND table_name='v_клиенты'\nORDER BY ordinal_position;`,
  },
  {
    question: 'Покажи колонки представления bank.v_транзакции',
    sql: `SELECT\n  column_name AS "Колонка",\n  data_type AS "Тип",\n  is_nullable AS "NULL?",\n  ordinal_position AS "№"\nFROM information_schema.columns\nWHERE table_schema='bank' AND table_name='v_транзакции'\nORDER BY ordinal_position;`,
  },
  {
    question: 'KPI по клиентам: всего, активные, средний доход, средний риск-скор',
    sql: `WITH kpi AS (SELECT * FROM bank.v_дашборд_клиенты)\nSELECT 'Всего клиентов' AS "Показатель", всего_клиентов::numeric AS "Значение" FROM kpi\nUNION ALL\nSELECT 'Активные клиенты' AS "Показатель", активные_клиенты::numeric AS "Значение" FROM kpi\nUNION ALL\nSELECT 'Средний доход (KZT)' AS "Показатель", средний_доход_kzt::numeric AS "Значение" FROM kpi\nUNION ALL\nSELECT 'Средний риск-скор' AS "Показатель", средний_риск_скор::numeric AS "Значение" FROM kpi;`,
  },
  {
    question: 'Средний доход по социальному статусу (KZT)',
    sql: `SELECT\n  социальный_статус AS "Социальный статус",\n  ROUND(AVG(доход_kzt))::bigint AS "Средний доход (KZT)"\nFROM bank.v_клиенты\nWHERE доход_kzt IS NOT NULL\nGROUP BY 1\nORDER BY 2 DESC;`,
  },
  {
    question: 'Топ-10 клиентов по доходу (KZT)',
    sql: `SELECT\n  номер_клиента AS "Номер клиента",\n  фио AS "ФИО",\n  доход_kzt::bigint AS "Доход (KZT)"\nFROM bank.v_клиенты\nWHERE доход_kzt IS NOT NULL\nORDER BY доход_kzt DESC\nLIMIT 10;`,
  },
  {
    question: 'Распределение клиентов по количеству детей',
    sql: `SELECT\n  дети AS "Дети",\n  COUNT(*)::bigint AS "Клиенты"\nFROM bank.v_клиенты\nGROUP BY 1\nORDER BY 1;`,
  },
  {
    question: 'Сумма транзакций по каналам (POS/ecom/ATM/P2P) за последние 30 дней',
    sql: `SELECT\n  CASE канал\n    WHEN 'pos' THEN 'POS'\n    WHEN 'ecom' THEN 'E-commerce'\n    WHEN 'atm' THEN 'ATM'\n    WHEN 'p2p' THEN 'P2P'\n    ELSE канал\n  END AS "Канал",\n  ROUND(SUM(сумма_kzt))::bigint AS "Сумма (KZT)"\nFROM bank.v_транзакции\nWHERE дата_время >= NOW() - INTERVAL '30 days'\n  AND статус='approved'\nGROUP BY 1\nORDER BY 2 DESC;`,
  },
];

// 3) Default pinned dashboard items (stable 4 widgets) for customers.
// NOTE: deterministic Vega-Lite specs (no LLM dependency).
export const DEFAULT_CUSTOMER_DASHBOARD_ITEMS: Array<{
  type: ChartType;
  sql: string;
  chartSchema: Record<string, any>;
}> = [
  {
    type: ChartType.BAR,
    sql: `WITH kpi AS (SELECT * FROM bank.v_дашборд_клиенты)\nSELECT 'Всего клиентов' AS "Показатель", всего_клиентов::numeric AS "Значение" FROM kpi\nUNION ALL\nSELECT 'Активные клиенты' AS "Показатель", активные_клиенты::numeric AS "Значение" FROM kpi\nUNION ALL\nSELECT 'Средний доход (KZT)' AS "Показатель", средний_доход_kzt::numeric AS "Значение" FROM kpi\nUNION ALL\nSELECT 'Средний риск-скор' AS "Показатель", средний_риск_скор::numeric AS "Значение" FROM kpi;`,
    chartSchema: {
      title: 'KPI по клиентам',
      mark: { type: 'bar' },
      encoding: {
        x: { field: 'Показатель', type: 'nominal', sort: null },
        y: { field: 'Значение', type: 'quantitative', axis: { format: ',.0f' } },
        tooltip: [
          { field: 'Показатель', type: 'nominal' },
          { field: 'Значение', type: 'quantitative', format: ',.2f' },
        ],
      },
    },
  },
  {
    type: ChartType.BAR,
    sql: `SELECT\n  социальный_статус AS "Социальный статус",\n  ROUND(AVG(доход_kzt))::bigint AS "Средний доход (KZT)"\nFROM bank.v_клиенты\nWHERE доход_kzt IS NOT NULL\nGROUP BY 1\nORDER BY 2 DESC;`,
    chartSchema: {
      title: 'Средний доход по соц. статусу',
      mark: { type: 'bar' },
      encoding: {
        x: { field: 'Социальный статус', type: 'nominal', sort: '-y' },
        y: { field: 'Средний доход (KZT)', type: 'quantitative', axis: { format: ',.0f' } },
        tooltip: [
          { field: 'Социальный статус', type: 'nominal' },
          { field: 'Средний доход (KZT)', type: 'quantitative', format: ',.0f' },
        ],
      },
    },
  },
  {
    type: ChartType.BAR,
    sql: `SELECT\n  фио AS "Клиент",\n  доход_kzt::bigint AS "Доход (KZT)"\nFROM bank.v_клиенты\nWHERE доход_kzt IS NOT NULL\nORDER BY доход_kzt DESC\nLIMIT 10;`,
    chartSchema: {
      title: 'Топ-10 клиентов по доходу',
      mark: { type: 'bar' },
      encoding: {
        y: { field: 'Клиент', type: 'nominal', sort: '-x' },
        x: { field: 'Доход (KZT)', type: 'quantitative', axis: { format: ',.0f' } },
        tooltip: [
          { field: 'Клиент', type: 'nominal' },
          { field: 'Доход (KZT)', type: 'quantitative', format: ',.0f' },
        ],
      },
    },
  },
  {
    type: ChartType.PIE,
    sql: `SELECT\n  дети AS "Дети",\n  COUNT(*)::bigint AS "Клиенты"\nFROM bank.v_клиенты\nGROUP BY 1\nORDER BY 1;`,
    chartSchema: {
      title: 'Распределение по количеству детей',
      mark: { type: 'arc', innerRadius: 40 },
      encoding: {
        theta: { field: 'Клиенты', type: 'quantitative' },
        color: { field: 'Дети', type: 'nominal' },
        tooltip: [
          { field: 'Дети', type: 'nominal' },
          { field: 'Клиенты', type: 'quantitative', format: ',.0f' },
        ],
      },
    },
  },
];
