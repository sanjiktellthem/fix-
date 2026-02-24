-- Patch 030: дашборды + совместимость по customer_name (для моделей/промптов)
-- Безопасно повторять.

-- 1) customer_name (если отсутствует)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'bank'
      AND table_name = 'customers'
      AND column_name = 'customer_name'
  ) THEN
    ALTER TABLE bank.customers ADD COLUMN customer_name TEXT;
  END IF;

  -- заполним пустые значения
  UPDATE bank.customers
  SET customer_name = TRIM(CONCAT_WS(' ', first_name, last_name))
  WHERE customer_name IS NULL OR customer_name = '';
END $$;

-- 2) триггер для автозаполнения customer_name
CREATE OR REPLACE FUNCTION bank.fn_set_customer_name() RETURNS trigger AS $$
BEGIN
  NEW.customer_name := TRIM(CONCAT_WS(' ', NEW.first_name, NEW.last_name));
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgname = 'trg_set_customer_name'
  ) THEN
    CREATE TRIGGER trg_set_customer_name
      BEFORE INSERT OR UPDATE OF first_name, last_name
      ON bank.customers
      FOR EACH ROW
      EXECUTE FUNCTION bank.fn_set_customer_name();
  END IF;
END $$;

-- 3) KPI-слой для дашборда клиентов (используется детерминированным dashboard-mode)
CREATE OR REPLACE VIEW bank.v_дашборд_клиенты AS
SELECT
  COUNT(*)::bigint                                              AS всего_клиентов,
  COUNT(*) FILTER (WHERE is_active)::bigint                      AS активные_клиенты,
  ROUND(AVG(salary_kzt))::bigint                                 AS средний_доход_kzt,
  ROUND(AVG(risk_score))::bigint                                 AS средний_риск_скор
FROM bank.customers;

COMMENT ON VIEW bank.v_дашборд_клиенты IS 'KPI по клиентам (всего/активные/средний доход/средний риск).';

-- 4) KPI-слой для дашборда транзакций (30 дней)
CREATE OR REPLACE VIEW bank.v_дашборд_транзакции_30д AS
SELECT
  COUNT(*) FILTER (WHERE статус='approved')::bigint                         AS транзакций,
  ROUND(COALESCE(SUM(сумма_kzt) FILTER (WHERE статус='approved'),0))::bigint AS сумма_kzt,
  ROUND(COALESCE(AVG(сумма_kzt) FILTER (WHERE статус='approved'),0))::bigint AS средний_чек_kzt,
  COUNT(*) FILTER (WHERE статус <> 'approved')::bigint                       AS отказано
FROM bank.v_транзакции
WHERE дата_время >= NOW() - INTERVAL '30 days';

COMMENT ON VIEW bank.v_дашборд_транзакции_30д IS 'KPI по транзакциям за последние 30 дней (approved).';

-- 5) Стабильный датасет «один SQL → 4 виджета» (можно использовать в отчётах)
-- Возвращаем русские подписи в таблице, но сохраняем _section для фильтров.
CREATE OR REPLACE VIEW bank.v_dashboard_txn30 AS
WITH tx AS (
  SELECT
    t.*,
    t.дата_время::date AS txn_date
  FROM bank.v_транзакции t
  WHERE t.дата_время >= NOW() - INTERVAL '30 days'
)
SELECT * FROM (
  -- KPI
  SELECT 'kpi'::text AS _section,
         'Сумма транзакций (KZT)'::text AS "Показатель",
         NULL::date AS "Дата",
         ROUND(COALESCE(SUM(сумма_kzt) FILTER (WHERE статус='approved'),0))::numeric AS "Значение",
         (TO_CHAR(ROUND(COALESCE(SUM(сумма_kzt) FILTER (WHERE статус='approved'),0)), 'FM999G999G999G990') || ' ₸')::text AS "Значение_текст"
  FROM tx

  UNION ALL
  SELECT 'kpi', 'Количество транзакций', NULL::date,
         COUNT(*) FILTER (WHERE статус='approved')::numeric,
         (COUNT(*) FILTER (WHERE статус='approved'))::text
  FROM tx

  UNION ALL
  SELECT 'kpi', 'Средний чек (KZT)', NULL::date,
         ROUND(COALESCE(AVG(сумма_kzt) FILTER (WHERE статус='approved'),0))::numeric,
         (TO_CHAR(ROUND(COALESCE(AVG(сумма_kzt) FILTER (WHERE статус='approved'),0)), 'FM999G999G999G990') || ' ₸')::text
  FROM tx

  UNION ALL
  SELECT 'kpi', 'Доля отказов (%)', NULL::date,
         (100.0 * COUNT(*) FILTER (WHERE статус <> 'approved') / NULLIF(COUNT(*),0))::numeric,
         (TO_CHAR(ROUND(100.0 * COUNT(*) FILTER (WHERE статус <> 'approved') / NULLIF(COUNT(*),0), 2), 'FM999G999G990D00') || ' %')::text
  FROM tx

  -- По каналам
  UNION ALL
  SELECT 'channel'::text,
         UPPER(канал)::text,
         NULL::date,
         ROUND(SUM(сумма_kzt))::numeric,
         (TO_CHAR(ROUND(SUM(сумма_kzt)), 'FM999G999G999G990') || ' ₸')::text
  FROM tx
  WHERE статус='approved'
  GROUP BY канал

  -- ТОП-10 клиентов
  UNION ALL
  SELECT 'top10'::text,
         фио::text,
         NULL::date,
         ROUND(SUM(сумма_kzt))::numeric,
         (TO_CHAR(ROUND(SUM(сумма_kzt)), 'FM999G999G999G990') || ' ₸')::text
  FROM tx
  WHERE статус='approved'
  GROUP BY фио
  ORDER BY SUM(сумма_kzt) DESC
  LIMIT 10

  -- Динамика по дням
  UNION ALL
  SELECT 'daily'::text,
         TO_CHAR(txn_date, 'YYYY-MM-DD')::text,
         txn_date::date,
         ROUND(SUM(сумма_kzt))::numeric,
         (TO_CHAR(ROUND(SUM(сумма_kzt)), 'FM999G999G999G990') || ' ₸')::text
  FROM tx
  WHERE статус='approved'
  GROUP BY txn_date
  ORDER BY txn_date
) s;

COMMENT ON VIEW bank.v_dashboard_txn30 IS 'Универсальный датасет для 4 виджетов (KPI/каналы/top10/динамика).';

-- 6) Русская витрина клиентов «для человека» (на всякий случай)
CREATE OR REPLACE VIEW bank.v_customers_ru AS
SELECT
  c.customer_id                                    AS "ID клиента",
  c.customer_no                                    AS "Номер клиента",
  COALESCE(c.customer_name, CONCAT_WS(' ', c.first_name, c.last_name)) AS "ФИО",
  c.social_category                                AS "Социальный статус",
  c.salary_kzt                                     AS "Зарплата (KZT)",
  c.children_cnt                                   AS "Кол-во детей",
  ci.city_name                                     AS "Город",
  c.created_at::date                               AS "Дата регистрации"
FROM bank.customers c
LEFT JOIN bank.cities ci ON ci.city_id = c.city_id;

COMMENT ON VIEW bank.v_customers_ru IS 'Витрина клиентов с русскими колонками (для экспорта/просмотра).';
