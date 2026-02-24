-- 030_ru_views.sql
-- Russian-friendly semantic views (no spaces in identifiers to avoid quoting issues).
-- Goal: allow NL2SQL and UI tables/charts to show fully Russian column names.

CREATE OR REPLACE VIEW bank.v_клиенты AS
SELECT
  c.customer_id                           AS id_клиента,
  c.customer_no                           AS номер_клиента,
  CONCAT_WS(' ', c.first_name, c.last_name) AS фио,
  c.first_name                            AS имя,
  c.last_name                             AS фамилия,
  CASE c.gender WHEN 'M' THEN 'М' WHEN 'F' THEN 'Ж' ELSE NULL END AS пол,
  c.age                                   AS возраст,
  c.marital_status                        AS семейное_положение,
  c.social_category                       AS социальный_статус,
  c.children_cnt                          AS дети,
  c.segment                               AS сегмент,
  c.income_band                           AS уровень_дохода,
  c.salary_kzt                            AS доход_kzt,
  c.risk_score                            AS риск_скор,
  c.kyc_level                             AS kyc_уровень,
  c.is_active                             AS активен,
  c.created_at                            AS дата_создания,
  r.region_name                           AS регион,
  ci.city_name                            AS город,
  b.branch_code                           AS код_филиала,
  b.branch_name                           AS филиал
FROM bank.customers c
JOIN bank.regions r  ON r.region_id = c.region_id
JOIN bank.cities  ci ON ci.city_id  = c.city_id
JOIN bank.branches b ON b.branch_id = c.branch_id;

COMMENT ON VIEW bank.v_клиенты IS 'Русская витрина клиентов (идентификаторы без пробелов, удобно для NL2SQL).';

-- Loans with current balance (principal - paid)
CREATE OR REPLACE VIEW bank.v_кредиты AS
WITH paid AS (
  SELECT loan_id, COALESCE(SUM(amount),0)::numeric(14,2) AS оплачено_kzt
  FROM bank.loan_payments
  GROUP BY 1
)
SELECT
  l.loan_id                               AS id_кредита,
  c.customer_id                           AS id_клиента,
  c.customer_no                           AS номер_клиента,
  CONCAT_WS(' ', c.first_name, c.last_name) AS фио,
  l.product                               AS продукт,
  l.issued_at                             AS дата_открытия,
  l.principal                             AS лимит_kzt,
  l.interest_rate                         AS ставка_годовых_проц,
  l.term_months                           AS срок_мес,
  l.status                                AS статус,
  l.closed_at                             AS дата_закрытия,
  ROUND((l.principal - COALESCE(p.оплачено_kzt,0))::numeric, 2) AS текущий_остаток_kzt,
  b.branch_code                           AS код_филиала,
  b.branch_name                           AS филиал,
  r.region_name                           AS регион,
  ci.city_name                            AS город
FROM bank.loans l
JOIN bank.customers c ON c.customer_id = l.customer_id
JOIN bank.branches b  ON b.branch_id = l.branch_id
JOIN bank.regions r   ON r.region_id = b.region_id
JOIN bank.cities ci   ON ci.city_id  = b.city_id
LEFT JOIN paid p      ON p.loan_id = l.loan_id;

COMMENT ON VIEW bank.v_кредиты IS 'Русская витрина кредитов с расчетом текущего остатка.';

-- Deposits with current balance (amount + topups + interest - withdraw)
CREATE OR REPLACE VIEW bank.v_депозиты AS
WITH mov AS (
  SELECT
    deposit_id,
    COALESCE(SUM(CASE WHEN movement_type IN ('topup','interest') THEN amount ELSE 0 END),0)::numeric(14,2) AS плюс_kzt,
    COALESCE(SUM(CASE WHEN movement_type = 'withdraw' THEN amount ELSE 0 END),0)::numeric(14,2) AS минус_kzt
  FROM bank.deposit_movements
  GROUP BY 1
)
SELECT
  d.deposit_id                            AS id_депозита,
  c.customer_id                           AS id_клиента,
  c.customer_no                           AS номер_клиента,
  CONCAT_WS(' ', c.first_name, c.last_name) AS фио,
  d.opened_at                             AS дата_открытия,
  d.maturity_date                         AS дата_погашения,
  d.amount                                AS сумма_депозита_kzt,
  d.rate                                  AS ставка_годовых_проц,
  d.status                                AS статус,
  ROUND((d.amount + COALESCE(m.плюс_kzt,0) - COALESCE(m.минус_kzt,0))::numeric, 2) AS текущий_остаток_kzt
FROM bank.deposits d
JOIN bank.customers c ON c.customer_id = d.customer_id
LEFT JOIN mov m ON m.deposit_id = d.deposit_id;

COMMENT ON VIEW bank.v_депозиты IS 'Русская витрина депозитов с расчетом текущего остатка.';

-- Card transactions joined to customer
CREATE OR REPLACE VIEW bank.v_транзакции AS
SELECT
  t.txn_id                                AS id_транзакции,
  t.txn_ts                                AS дата_время,
  c.customer_id                           AS id_клиента,
  c.customer_no                           AS номер_клиента,
  CONCAT_WS(' ', c.first_name, c.last_name) AS фио,
  t.channel                               AS канал,
  t.merchant_category                     AS категория,
  t.amount                                AS сумма_kzt,
  t.direction                             AS направление,
  t.status                                AS статус,
  t.is_fraud                              AS фрод,
  ci.city_name                            AS город,
  r.region_name                           AS регион
FROM bank.card_transactions t
JOIN bank.cards ca ON ca.card_id = t.card_id
JOIN bank.customers c ON c.customer_id = ca.customer_id
JOIN bank.cities ci ON ci.city_id = t.city_id
JOIN bank.regions r ON r.region_id = ci.region_id;

COMMENT ON VIEW bank.v_транзакции IS 'Русская витрина транзакций по картам (POS/ecom/ATM/P2P).';
