-- Patch: views with human-readable names + friendly field aliases for NL2SQL
--
-- These views are the recommended modeling base for Wren UI.
-- They include BOTH the new column names (social_category, children_cnt, salary_kzt)
-- and backward-compatible aliases (social_status, children_count, monthly_income_kzt, etc.),
-- so the LLM won't fail if it uses older field names.

CREATE OR REPLACE VIEW bank.v_customer_risk_profile AS
SELECT
  c.customer_id,
  c.customer_no,

  -- human-friendly names
  CONCAT_WS(' ', c.first_name, c.last_name) AS customer_name,
  CONCAT_WS(' ', c.first_name, c.last_name) AS full_name,
  CONCAT_WS(' ', c.first_name, c.last_name) AS name,
  c.first_name,
  c.last_name,

  -- demographics
  c.age,
  c.gender,
  c.marital_status,

  -- SOCIAL / FAMILY (new names + compat aliases)
  c.social_category,
  c.social_category AS social_status,
  c.children_cnt,
  c.children_cnt AS children_count,
  c.children_cnt AS children,
  c.children_cnt AS kids,

  -- INCOME (new names + compat aliases)
  c.salary_kzt,
  c.salary_kzt AS monthly_income_kzt,
  c.salary_kzt AS income_kzt,
  c.salary_kzt AS salary,
  c.income_band,

  -- risk
  c.risk_score,

  -- geo
  r.region_name AS region,
  ci.city_name  AS city,

  -- credit aggregates
  COUNT(l.loan_id) AS credit_count,
  COALESCE(SUM(l.principal), 0)::numeric(14,2) AS total_principal,
  CASE
    WHEN SUM(CASE WHEN l.status='default' THEN 1 ELSE 0 END) > 0 THEN 'default'
    WHEN SUM(CASE WHEN l.status='active' THEN 1 ELSE 0 END) > 0 THEN 'active'
    WHEN COUNT(l.loan_id) = 0 THEN 'no_loans'
    ELSE 'closed'
  END AS credit_status,

  -- branch
  b.branch_code,
  b.branch_name
FROM bank.customers c
JOIN bank.regions r ON r.region_id = c.region_id
JOIN bank.cities  ci ON ci.city_id = c.city_id
JOIN bank.branches b ON b.branch_id = c.branch_id
LEFT JOIN bank.loans l ON l.customer_id = c.customer_id
GROUP BY
  c.customer_id, c.customer_no, c.first_name, c.last_name, c.age,
  c.gender, c.marital_status,
  c.social_category, c.children_cnt, c.salary_kzt, c.income_band, c.risk_score,
  r.region_name, ci.city_name, b.branch_code, b.branch_name;


CREATE OR REPLACE VIEW bank.v_customer_dim AS
SELECT
  c.customer_id,
  c.customer_no,

  CONCAT_WS(' ', c.first_name, c.last_name) AS customer_name,
  CONCAT_WS(' ', c.first_name, c.last_name) AS full_name,
  CONCAT_WS(' ', c.first_name, c.last_name) AS name,
  c.first_name,
  c.last_name,

  c.gender,
  c.age,
  c.marital_status,

  -- SOCIAL / FAMILY (new names + compat aliases)
  c.social_category,
  c.social_category AS social_status,
  c.children_cnt,
  c.children_cnt AS children_count,
  c.children_cnt AS children,
  c.children_cnt AS kids,

  -- SEGMENT
  c.segment,

  -- INCOME (new names + compat aliases)
  c.income_band,
  c.salary_kzt,
  c.salary_kzt AS monthly_income_kzt,
  c.salary_kzt AS income_kzt,
  c.salary_kzt AS salary,

  -- risk / kyc
  c.risk_score,
  c.kyc_level,

  c.is_active,
  c.created_at,

  -- geo / branch
  r.region_name AS region,
  ci.city_name  AS city,
  b.branch_code,
  b.branch_name
FROM bank.customers c
JOIN bank.regions r  ON r.region_id = c.region_id
JOIN bank.cities  ci ON ci.city_id = c.city_id
JOIN bank.branches b ON b.branch_id = c.branch_id;


CREATE OR REPLACE VIEW bank.v_loan_portfolio_by_customer AS
SELECT
  d.customer_id,
  d.customer_no,
  d.customer_name,
  d.full_name,
  d.gender,
  d.age,
  d.marital_status,

  -- SOCIAL / FAMILY
  d.social_category,
  d.social_category AS social_status,
  d.children_cnt,
  d.children_cnt AS children_count,

  -- INCOME
  d.salary_kzt,
  d.salary_kzt AS monthly_income_kzt,

  -- geo / branch
  d.region,
  d.city,
  d.branch_code,
  d.branch_name,

  -- loan aggregates
  COUNT(l.loan_id) AS loan_count,
  COALESCE(SUM(l.principal), 0)::numeric(14,2) AS total_principal,
  COALESCE(AVG(l.interest_rate), 0)::numeric(6,2) AS avg_interest_rate,
  SUM(CASE WHEN l.status='active' THEN 1 ELSE 0 END) AS active_loans,
  SUM(CASE WHEN l.status='default' THEN 1 ELSE 0 END) AS default_loans,
  SUM(CASE WHEN l.status='closed' THEN 1 ELSE 0 END) AS closed_loans
FROM bank.v_customer_dim d
LEFT JOIN bank.loans l ON l.customer_id = d.customer_id
GROUP BY
  d.customer_id, d.customer_no, d.customer_name, d.full_name,
  d.gender, d.age, d.marital_status,
  d.social_category, d.children_cnt,
  d.salary_kzt,
  d.region, d.city, d.branch_code, d.branch_name;


-- safe monthly issuance view (does not parse strings)
CREATE OR REPLACE VIEW bank.v_loan_issuance_monthly AS
SELECT
  DATE_TRUNC('month', l.issued_at)::date AS month,
  COUNT(*) AS loans_cnt,
  COALESCE(SUM(l.principal), 0)::numeric(14,2) AS total_principal
FROM bank.loans l
WHERE l.issued_at IS NOT NULL
GROUP BY 1
ORDER BY 1;
