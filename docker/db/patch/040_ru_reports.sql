-- 040_ru_reports.sql
-- Human-readable Russian reports/views for demo (like screenshot #3).

-- Credit balances for loans opened since 2019-01-01
CREATE OR REPLACE VIEW bank.v_отчет_остатки_кредитов_с_2019 AS
SELECT
  ('DOG_NUM_' || LEFT(REPLACE(k.id_кредита::text,'-',''), 8)) AS "Номер договора",
  k.дата_открытия                                            AS "Дата открытия",
  k.лимит_kzt::bigint                                        AS "Лимит кредита (KZT)",
  k.статус                                                   AS "Статус",
  k.текущий_остаток_kzt::bigint                              AS "Текущий остаток (KZT)",
  CURRENT_DATE                                               AS "Дата остатка",
  k.номер_клиента                                            AS "Номер клиента",
  k.фио                                                      AS "ФИО",
  k.филиал                                                   AS "Филиал",
  k.регион                                                   AS "Регион",
  k.город                                                    AS "Город"
FROM bank.v_кредиты k
WHERE k.дата_открытия >= DATE '2019-01-01';

COMMENT ON VIEW bank.v_отчет_остатки_кредитов_с_2019 IS 'Отчет по остаткам кредитов, открытым с 2019 года (демо).';

-- Compact dashboard datasets (client/loans/deposits/transactions)
CREATE OR REPLACE VIEW bank.v_дашборд_клиенты AS
SELECT
  COUNT(*)::bigint                                                AS всего_клиентов,
  SUM(CASE WHEN активен THEN 1 ELSE 0 END)::bigint                 AS активные_клиенты,
  ROUND(AVG(доход_kzt))::bigint                                    AS средний_доход_kzt,
  ROUND(AVG(риск_скор))::int                                       AS средний_риск_скор
FROM bank.v_клиенты
WHERE доход_kzt IS NOT NULL;

COMMENT ON VIEW bank.v_дашборд_клиенты IS 'KPI по клиентам (одна строка).';

-- Transactions KPI (last 30 days)
CREATE OR REPLACE VIEW bank.v_дашборд_транзакции_30д AS
SELECT
  COUNT(*)::bigint                                        AS транзакций,
  ROUND(SUM(сумма_kzt))::bigint                            AS сумма_kzt,
  ROUND(AVG(сумма_kzt))::bigint                            AS средний_чек_kzt,
  SUM(CASE WHEN статус='declined' THEN 1 ELSE 0 END)::bigint AS отклонено
FROM bank.v_транзакции
WHERE дата_время >= NOW() - INTERVAL '30 days';

COMMENT ON VIEW bank.v_дашборд_транзакции_30д IS 'KPI по транзакциям за 30 дней (одна строка).';
