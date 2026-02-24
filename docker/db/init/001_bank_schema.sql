-- 001_bank_schema.sql
-- Synthetic banking dataset for demo dashboards (no personal data).
--
-- Requirements captured from the user's TЗ:
-- - Bank with products: loans, deposits, current accounts, cards
-- - Customers distributed across regions & cities of Kazakhstan (RK)
-- - Customers tied to branches (filials)
-- - Segments: individuals, SME, corporate
-- - Card operations + mobile banking data
-- - Loan portfolio + deposit portfolio

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE SCHEMA IF NOT EXISTS bank;

-- Schema for ad-hoc user uploads (CSV / Excel imports from the UI).
-- Keeping uploads separate makes the core demo schema stable/clean.
CREATE SCHEMA IF NOT EXISTS uploads;

-- Drop in dependency order (idempotent init)
DROP VIEW IF EXISTS bank.v_loan_issuance_monthly;
DROP VIEW IF EXISTS bank.v_loan_portfolio_by_customer;
DROP VIEW IF EXISTS bank.v_customer_dim;
DROP VIEW IF EXISTS bank.v_customer_risk_profile;
DROP TABLE IF EXISTS bank.mobile_sessions;
DROP TABLE IF EXISTS bank.card_transactions;
DROP TABLE IF EXISTS bank.cards;
DROP TABLE IF EXISTS bank.account_balance_snapshot;
DROP TABLE IF EXISTS bank.current_accounts;
DROP TABLE IF EXISTS bank.deposit_movements;
DROP TABLE IF EXISTS bank.deposits;
DROP TABLE IF EXISTS bank.loan_payments;
DROP TABLE IF EXISTS bank.loans;
DROP TABLE IF EXISTS bank.customers;
DROP TABLE IF EXISTS bank.branches;
DROP TABLE IF EXISTS bank.cities;
DROP TABLE IF EXISTS bank.regions;

-- -------------------------
-- Geography & branches
-- -------------------------
CREATE TABLE bank.regions (
  region_id   SMALLSERIAL PRIMARY KEY,
  region_name TEXT NOT NULL UNIQUE
);

CREATE TABLE bank.cities (
  city_id     SMALLSERIAL PRIMARY KEY,
  city_name   TEXT NOT NULL UNIQUE,
  region_id   SMALLINT NOT NULL REFERENCES bank.regions(region_id)
);

CREATE TABLE bank.branches (
  branch_id    SERIAL PRIMARY KEY,
  branch_code  TEXT NOT NULL UNIQUE,
  branch_name  TEXT NOT NULL,
  region_id    SMALLINT NOT NULL REFERENCES bank.regions(region_id),
  city_id      SMALLINT NOT NULL REFERENCES bank.cities(city_id),
  address      TEXT NOT NULL,
  opened_at    DATE NOT NULL
);

-- -------------------------
-- Customers
-- -------------------------
CREATE TABLE bank.customers (
  customer_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_no     BIGINT NOT NULL UNIQUE,
  segment         TEXT NOT NULL CHECK (segment IN ('individual','sme','corporate')),
  branch_id       INT NOT NULL REFERENCES bank.branches(branch_id),
  region_id       SMALLINT NOT NULL REFERENCES bank.regions(region_id),
  city_id         SMALLINT NOT NULL REFERENCES bank.cities(city_id),
  created_at      TIMESTAMPTZ NOT NULL,
  first_name      TEXT,
  last_name       TEXT,
  gender          TEXT CHECK (gender IN ('M','F')),
  age             INT NOT NULL CHECK (age BETWEEN 18 AND 75),
  marital_status  TEXT CHECK (marital_status IN ('холост/не замужем','женат/замужем','разведен(а)','вдовец/вдова')),
  social_category TEXT CHECK (social_category IN ('работает','самозанятый','студент','безработный','пенсионер')),
  children_cnt   INT CHECK (children_cnt BETWEEN 0 AND 10),
  income_band     TEXT NOT NULL CHECK (income_band IN ('low','mid','high','very_high')),
  salary_kzt      NUMERIC(12,2),
  risk_score      INT NOT NULL CHECK (risk_score BETWEEN 300 AND 850),
  kyc_level       TEXT NOT NULL CHECK (kyc_level IN ('basic','standard','enhanced')),
  is_active       BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE INDEX idx_customers_region ON bank.customers(region_id);
CREATE INDEX idx_customers_city ON bank.customers(city_id);
CREATE INDEX idx_customers_branch ON bank.customers(branch_id);
CREATE INDEX idx_customers_risk ON bank.customers(risk_score DESC);
CREATE INDEX idx_customers_created_at ON bank.customers(created_at);

-- -------------------------
-- Current accounts & balance snapshots
-- -------------------------
CREATE TABLE bank.current_accounts (
  account_id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id  UUID NOT NULL REFERENCES bank.customers(customer_id),
  iban         TEXT NOT NULL UNIQUE,
  currency     TEXT NOT NULL DEFAULT 'KZT',
  opened_at    DATE NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('active','closed','blocked'))
);

CREATE INDEX idx_current_accounts_customer ON bank.current_accounts(customer_id);

CREATE TABLE bank.account_balance_snapshot (
  as_of_date   DATE NOT NULL,
  account_id   UUID NOT NULL REFERENCES bank.current_accounts(account_id) ON DELETE CASCADE,
  balance      NUMERIC(14,2) NOT NULL,
  PRIMARY KEY (as_of_date, account_id)
);

CREATE INDEX idx_balance_as_of ON bank.account_balance_snapshot(as_of_date);

-- -------------------------
-- Cards & transactions
-- -------------------------
CREATE TABLE bank.cards (
  card_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES bank.customers(customer_id),
  account_id  UUID NOT NULL REFERENCES bank.current_accounts(account_id),
  card_type   TEXT NOT NULL CHECK (card_type IN ('debit','credit')),
  product     TEXT NOT NULL CHECK (product IN ('classic','gold','platinum','business')),
  issued_at   DATE NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('active','blocked','expired')),
  masked_pan  TEXT NOT NULL
);

CREATE INDEX idx_cards_customer ON bank.cards(customer_id);
CREATE INDEX idx_cards_account ON bank.cards(account_id);

CREATE TABLE bank.card_transactions (
  txn_id      BIGSERIAL PRIMARY KEY,
  card_id     UUID NOT NULL REFERENCES bank.cards(card_id) ON DELETE CASCADE,
  txn_ts      TIMESTAMPTZ NOT NULL,
  city_id     SMALLINT NOT NULL REFERENCES bank.cities(city_id),
  channel     TEXT NOT NULL CHECK (channel IN ('pos','ecom','atm','p2p')),
  mcc         INT NOT NULL,
  merchant_category TEXT NOT NULL,
  amount      NUMERIC(14,2) NOT NULL,
  currency    TEXT NOT NULL DEFAULT 'KZT',
  direction   TEXT NOT NULL CHECK (direction IN ('debit','credit')),
  status      TEXT NOT NULL CHECK (status IN ('approved','declined','reversed')),
  is_fraud    BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX idx_card_txn_ts ON bank.card_transactions(txn_ts);
CREATE INDEX idx_card_txn_card ON bank.card_transactions(card_id);
CREATE INDEX idx_card_txn_city ON bank.card_transactions(city_id);

-- -------------------------
-- Mobile banking
-- -------------------------
CREATE TABLE bank.mobile_sessions (
  session_id  BIGSERIAL PRIMARY KEY,
  customer_id UUID NOT NULL REFERENCES bank.customers(customer_id) ON DELETE CASCADE,
  started_ts  TIMESTAMPTZ NOT NULL,
  ended_ts    TIMESTAMPTZ NOT NULL,
  device_os   TEXT NOT NULL CHECK (device_os IN ('android','ios')),
  app_version TEXT NOT NULL,
  events_cnt  INT NOT NULL CHECK (events_cnt BETWEEN 1 AND 500),
  is_crash    BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX idx_mobile_started ON bank.mobile_sessions(started_ts);
CREATE INDEX idx_mobile_customer ON bank.mobile_sessions(customer_id);

-- -------------------------
-- Loans (credit portfolio)
-- -------------------------
CREATE TABLE bank.loans (
  loan_id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id   UUID NOT NULL REFERENCES bank.customers(customer_id),
  branch_id     INT NOT NULL REFERENCES bank.branches(branch_id),
  issued_at     DATE NOT NULL,
  product       TEXT NOT NULL CHECK (product IN ('cash','auto','mortgage','business')),
  principal     NUMERIC(14,2) NOT NULL CHECK (principal > 0),
  interest_rate NUMERIC(6,2) NOT NULL CHECK (interest_rate > 0),
  term_months   INT NOT NULL CHECK (term_months BETWEEN 6 AND 360),
  status        TEXT NOT NULL CHECK (status IN ('active','closed','default','restructured')),
  closed_at     DATE NULL
);

CREATE INDEX idx_loans_customer ON bank.loans(customer_id);
CREATE INDEX idx_loans_issued_at ON bank.loans(issued_at);
CREATE INDEX idx_loans_status ON bank.loans(status);

CREATE TABLE bank.loan_payments (
  payment_id BIGSERIAL PRIMARY KEY,
  loan_id    UUID NOT NULL REFERENCES bank.loans(loan_id) ON DELETE CASCADE,
  paid_at    DATE NOT NULL,
  amount     NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  is_late    BOOLEAN NOT NULL,
  days_late  INT NOT NULL CHECK (days_late BETWEEN 0 AND 180)
);

CREATE INDEX idx_loan_payments_paid_at ON bank.loan_payments(paid_at);
CREATE INDEX idx_loan_payments_loan ON bank.loan_payments(loan_id);

-- -------------------------
-- Deposits (deposit portfolio)
-- -------------------------
CREATE TABLE bank.deposits (
  deposit_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id   UUID NOT NULL REFERENCES bank.customers(customer_id),
  opened_at     DATE NOT NULL,
  maturity_date DATE NOT NULL,
  amount        NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  rate          NUMERIC(6,2) NOT NULL CHECK (rate > 0),
  status        TEXT NOT NULL CHECK (status IN ('active','closed'))
);

CREATE INDEX idx_deposits_customer ON bank.deposits(customer_id);
CREATE INDEX idx_deposits_opened ON bank.deposits(opened_at);

CREATE TABLE bank.deposit_movements (
  movement_id BIGSERIAL PRIMARY KEY,
  deposit_id  UUID NOT NULL REFERENCES bank.deposits(deposit_id) ON DELETE CASCADE,
  ts          DATE NOT NULL,
  movement_type TEXT NOT NULL CHECK (movement_type IN ('topup','withdraw','interest')),
  amount      NUMERIC(14,2) NOT NULL
);

CREATE INDEX idx_dep_mov_ts ON bank.deposit_movements(ts);
CREATE INDEX idx_dep_mov_dep ON bank.deposit_movements(deposit_id);

-- -------------------------
-- Convenience view for the exact "top-20 highest risk_score" question
-- -------------------------
CREATE VIEW bank.v_customer_risk_profile AS
SELECT
  c.customer_id,
  c.customer_no,
  CONCAT_WS(' ', c.first_name, c.last_name) AS customer_name,
  c.age,
  c.gender,
  c.marital_status,
  c.social_category,
  c.children_cnt,
  c.salary_kzt,
  r.region_name AS region,
  ci.city_name  AS city,
  c.income_band,
  c.risk_score,
  COUNT(l.loan_id) AS credit_count,
  COALESCE(SUM(l.principal), 0)::numeric(14,2) AS total_principal,
  CASE
    WHEN SUM(CASE WHEN l.status='default' THEN 1 ELSE 0 END) > 0 THEN 'default'
    WHEN SUM(CASE WHEN l.status='active' THEN 1 ELSE 0 END) > 0 THEN 'active'
    WHEN COUNT(l.loan_id) = 0 THEN 'no_loans'
    ELSE 'closed'
  END AS credit_status,
  b.branch_code,
  b.branch_name
FROM bank.customers c
JOIN bank.regions r ON r.region_id = c.region_id
JOIN bank.cities  ci ON ci.city_id = c.city_id
JOIN bank.branches b ON b.branch_id = c.branch_id
LEFT JOIN bank.loans l ON l.customer_id = c.customer_id
GROUP BY
  c.customer_id, c.customer_no, c.first_name, c.last_name, c.age,
  c.gender, c.marital_status, c.children_cnt, c.salary_kzt,
  c.social_category,
  r.region_name, ci.city_name, c.income_band, c.risk_score, b.branch_code, b.branch_name;

-- -------------------------
-- Customer dimension with human-readable fields (use this for answers instead of raw UUIDs)
-- -------------------------
CREATE VIEW bank.v_customer_dim AS
SELECT
  c.customer_id,
  c.customer_no,
  CONCAT_WS(' ', c.first_name, c.last_name) AS customer_name,
  c.first_name,
  c.last_name,
  c.gender,
  c.age,
  c.marital_status,
  c.social_category,
  c.children_cnt,
  c.segment,
  c.income_band,
  c.salary_kzt,
  c.risk_score,
  c.kyc_level,
  c.is_active,
  c.created_at,
  r.region_name AS region,
  ci.city_name  AS city,
  b.branch_code,
  b.branch_name
FROM bank.customers c
JOIN bank.regions r  ON r.region_id = c.region_id
JOIN bank.cities  ci ON ci.city_id = c.city_id
JOIN bank.branches b ON b.branch_id = c.branch_id;

-- -------------------------
-- Loan portfolio aggregated by customer (already includes customer_name)
-- -------------------------
CREATE VIEW bank.v_loan_portfolio_by_customer AS
SELECT
  d.customer_id,
  d.customer_no,
  d.customer_name,
  d.gender,
  d.age,
  d.marital_status,
  d.social_category,
  d.children_cnt,
  d.salary_kzt,
  d.region,
  d.city,
  d.branch_code,
  d.branch_name,
  COUNT(l.loan_id) AS loan_count,
  COALESCE(SUM(l.principal), 0)::numeric(14,2) AS total_principal,
  COALESCE(AVG(l.interest_rate), 0)::numeric(6,2) AS avg_interest_rate,
  SUM(CASE WHEN l.status='active' THEN 1 ELSE 0 END) AS active_loans,
  SUM(CASE WHEN l.status='default' THEN 1 ELSE 0 END) AS default_loans,
  MAX(l.issued_at) AS last_issued_at
FROM bank.v_customer_dim d
LEFT JOIN bank.loans l ON l.customer_id = d.customer_id
GROUP BY
  d.customer_id, d.customer_no, d.customer_name, d.gender, d.age,
  d.marital_status, d.social_category, d.children_cnt, d.salary_kzt,
  d.region, d.city, d.branch_code, d.branch_name;

-- -------------------------
-- Loan issuance time series (month-level) for stable charting
-- -------------------------
CREATE VIEW bank.v_loan_issuance_monthly AS
SELECT
  DATE_TRUNC('month', l.issued_at)::date AS month,
  COUNT(*) AS loans_cnt,
  SUM(l.principal)::numeric(14,2) AS principal_sum
FROM bank.loans l
GROUP BY 1;

-- -------------------------
-- Descriptions (AI-friendly metadata)
-- -------------------------
COMMENT ON SCHEMA bank IS 'Synthetic demo banking dataset (Kazakhstan). No personal data. Used for dashboards and NL2SQL demos.';
COMMENT ON SCHEMA uploads IS 'Tables uploaded by users from the UI (CSV/Excel). Kept separate from the core demo schema.';

-- regions
COMMENT ON TABLE bank.regions IS 'Administrative regions of Kazakhstan + major cities (Astana/Almaty/Shymkent) used for geographic analytics.';
COMMENT ON COLUMN bank.regions.region_id IS 'Surrogate key of the region.';
COMMENT ON COLUMN bank.regions.region_name IS 'Human-readable region name.';

-- cities
COMMENT ON TABLE bank.cities IS 'Cities within regions. Used for branch and transaction geography.';
COMMENT ON COLUMN bank.cities.city_id IS 'Surrogate key of the city.';
COMMENT ON COLUMN bank.cities.city_name IS 'Human-readable city name.';
COMMENT ON COLUMN bank.cities.region_id IS 'FK to bank.regions: the region this city belongs to.';

-- branches
COMMENT ON TABLE bank.branches IS 'Bank branches (filials). Customers are attached to one branch.';
COMMENT ON COLUMN bank.branches.branch_id IS 'Surrogate key of the branch.';
COMMENT ON COLUMN bank.branches.branch_code IS 'Unique branch code.';
COMMENT ON COLUMN bank.branches.branch_name IS 'Branch display name.';
COMMENT ON COLUMN bank.branches.region_id IS 'FK to bank.regions: branch region.';
COMMENT ON COLUMN bank.branches.city_id IS 'FK to bank.cities: branch city.';
COMMENT ON COLUMN bank.branches.address IS 'Synthetic address string for demo.';
COMMENT ON COLUMN bank.branches.opened_at IS 'Branch opening date.';

-- customers
COMMENT ON TABLE bank.customers IS 'Synthetic customers. No PII. Used for segmentation, risk, and geo analytics.';
COMMENT ON COLUMN bank.customers.customer_id IS 'Customer UUID (primary key).';
COMMENT ON COLUMN bank.customers.customer_no IS 'Stable numeric customer identifier (used for joins and demos).';
COMMENT ON COLUMN bank.customers.segment IS 'Customer segment: individual / SME / corporate.';
COMMENT ON COLUMN bank.customers.branch_id IS 'FK to bank.branches: customer home branch.';
COMMENT ON COLUMN bank.customers.region_id IS 'FK to bank.regions: customer region (derived from branch/city).';
COMMENT ON COLUMN bank.customers.city_id IS 'FK to bank.cities: customer city (derived from branch).';
COMMENT ON COLUMN bank.customers.created_at IS 'Customer onboarding timestamp.';
COMMENT ON COLUMN bank.customers.age IS 'Customer age bucket (synthetic, 18–75).';
COMMENT ON COLUMN bank.customers.social_category IS 'Social category / occupation group (работает, самозанятый, студент, безработный, пенсионер).';
COMMENT ON COLUMN bank.customers.income_band IS 'Income band: low / mid / high / very_high.';
COMMENT ON COLUMN bank.customers.risk_score IS 'Credit risk score (synthetic, 300–850).';
COMMENT ON COLUMN bank.customers.kyc_level IS 'KYC verification level: basic / standard / enhanced.';
COMMENT ON COLUMN bank.customers.is_active IS 'Whether customer is active (synthetic flag).';

-- current accounts
COMMENT ON TABLE bank.current_accounts IS 'Current accounts (one per customer) linked to cards and balances.';
COMMENT ON COLUMN bank.current_accounts.account_id IS 'Account UUID (primary key).';
COMMENT ON COLUMN bank.current_accounts.customer_id IS 'FK to bank.customers: account owner.';
COMMENT ON COLUMN bank.current_accounts.iban IS 'Synthetic IBAN identifier.';
COMMENT ON COLUMN bank.current_accounts.currency IS 'Account currency (default KZT).';
COMMENT ON COLUMN bank.current_accounts.opened_at IS 'Account opening date.';
COMMENT ON COLUMN bank.current_accounts.status IS 'Account status: active / closed / blocked.';

-- balance snapshots
COMMENT ON TABLE bank.account_balance_snapshot IS 'Monthly account balance snapshots for time-series analytics.';
COMMENT ON COLUMN bank.account_balance_snapshot.as_of_date IS 'Snapshot date (month-level).';
COMMENT ON COLUMN bank.account_balance_snapshot.account_id IS 'FK to bank.current_accounts.';
COMMENT ON COLUMN bank.account_balance_snapshot.balance IS 'Balance at snapshot date.';

-- cards
COMMENT ON TABLE bank.cards IS 'Payment cards linked to current accounts.';
COMMENT ON COLUMN bank.cards.card_id IS 'Card UUID (primary key).';
COMMENT ON COLUMN bank.cards.customer_id IS 'FK to bank.customers: card owner.';
COMMENT ON COLUMN bank.cards.account_id IS 'FK to bank.current_accounts: settlement account.';
COMMENT ON COLUMN bank.cards.card_type IS 'Card type: debit or credit.';
COMMENT ON COLUMN bank.cards.product IS 'Card product tier: classic / gold / platinum / business.';
COMMENT ON COLUMN bank.cards.issued_at IS 'Card issue date.';
COMMENT ON COLUMN bank.cards.status IS 'Card status: active / blocked / expired.';
COMMENT ON COLUMN bank.cards.masked_pan IS 'Masked PAN for demo (last 4 only).';

-- card transactions
COMMENT ON TABLE bank.card_transactions IS 'Card transactions across channels (POS/e-commerce/ATM/P2P).';
COMMENT ON COLUMN bank.card_transactions.txn_id IS 'Transaction surrogate key.';
COMMENT ON COLUMN bank.card_transactions.card_id IS 'FK to bank.cards.';
COMMENT ON COLUMN bank.card_transactions.txn_ts IS 'Transaction timestamp.';
COMMENT ON COLUMN bank.card_transactions.city_id IS 'FK to bank.cities: transaction location.';
COMMENT ON COLUMN bank.card_transactions.channel IS 'Channel: pos / ecom / atm / p2p.';
COMMENT ON COLUMN bank.card_transactions.mcc IS 'Merchant category code (MCC).';
COMMENT ON COLUMN bank.card_transactions.merchant_category IS 'Human-readable MCC category (synthetic mapping).';
COMMENT ON COLUMN bank.card_transactions.amount IS 'Transaction amount.';
COMMENT ON COLUMN bank.card_transactions.currency IS 'Transaction currency (default KZT).';
COMMENT ON COLUMN bank.card_transactions.direction IS 'Debit or credit direction.';
COMMENT ON COLUMN bank.card_transactions.status IS 'Transaction status: approved / declined / reversed.';
COMMENT ON COLUMN bank.card_transactions.is_fraud IS 'Synthetic fraud flag.';

-- mobile sessions
COMMENT ON TABLE bank.mobile_sessions IS 'Mobile banking sessions for usage analytics (DAU/MAU, crashes, engagement).';
COMMENT ON COLUMN bank.mobile_sessions.session_id IS 'Session surrogate key.';
COMMENT ON COLUMN bank.mobile_sessions.customer_id IS 'FK to bank.customers.';
COMMENT ON COLUMN bank.mobile_sessions.started_ts IS 'Session start timestamp.';
COMMENT ON COLUMN bank.mobile_sessions.ended_ts IS 'Session end timestamp.';
COMMENT ON COLUMN bank.mobile_sessions.device_os IS 'Device OS: android / ios.';
COMMENT ON COLUMN bank.mobile_sessions.app_version IS 'App version string.';
COMMENT ON COLUMN bank.mobile_sessions.events_cnt IS 'Number of events during the session.';
COMMENT ON COLUMN bank.mobile_sessions.is_crash IS 'Whether the session ended with a crash (synthetic).';

-- loans
COMMENT ON TABLE bank.loans IS 'Loan portfolio: issued loans per customer and branch.';
COMMENT ON COLUMN bank.loans.loan_id IS 'Loan UUID (primary key).';
COMMENT ON COLUMN bank.loans.customer_id IS 'FK to bank.customers: borrower.';
COMMENT ON COLUMN bank.loans.branch_id IS 'FK to bank.branches: issuing branch.';
COMMENT ON COLUMN bank.loans.issued_at IS 'Loan issue date.';
COMMENT ON COLUMN bank.loans.product IS 'Loan product: cash / auto / mortgage / business.';
COMMENT ON COLUMN bank.loans.principal IS 'Original principal amount.';
COMMENT ON COLUMN bank.loans.interest_rate IS 'Annual interest rate (percent).';
COMMENT ON COLUMN bank.loans.term_months IS 'Loan term in months.';
COMMENT ON COLUMN bank.loans.status IS 'Loan status: active / closed / default / restructured.';
COMMENT ON COLUMN bank.loans.closed_at IS 'Loan close date (if closed).';

-- loan payments
COMMENT ON TABLE bank.loan_payments IS 'Loan payment events (used for delinquency / lateness analytics).';
COMMENT ON COLUMN bank.loan_payments.payment_id IS 'Payment surrogate key.';
COMMENT ON COLUMN bank.loan_payments.loan_id IS 'FK to bank.loans.';
COMMENT ON COLUMN bank.loan_payments.paid_at IS 'Payment date.';
COMMENT ON COLUMN bank.loan_payments.amount IS 'Payment amount.';
COMMENT ON COLUMN bank.loan_payments.is_late IS 'Whether the payment was late.';
COMMENT ON COLUMN bank.loan_payments.days_late IS 'Days late (0–180).';

-- deposits
COMMENT ON TABLE bank.deposits IS 'Deposit portfolio: term deposits opened by customers.';
COMMENT ON COLUMN bank.deposits.deposit_id IS 'Deposit UUID (primary key).';
COMMENT ON COLUMN bank.deposits.customer_id IS 'FK to bank.customers: depositor.';
COMMENT ON COLUMN bank.deposits.opened_at IS 'Deposit opening date.';
COMMENT ON COLUMN bank.deposits.maturity_date IS 'Deposit maturity date.';
COMMENT ON COLUMN bank.deposits.amount IS 'Deposit amount.';
COMMENT ON COLUMN bank.deposits.rate IS 'Deposit interest rate (percent).';
COMMENT ON COLUMN bank.deposits.status IS 'Deposit status: active / closed.';

-- deposit movements
COMMENT ON TABLE bank.deposit_movements IS 'Cash flows on deposits: topups, withdrawals, accrued interest.';
COMMENT ON COLUMN bank.deposit_movements.movement_id IS 'Movement surrogate key.';
COMMENT ON COLUMN bank.deposit_movements.deposit_id IS 'FK to bank.deposits.';
COMMENT ON COLUMN bank.deposit_movements.ts IS 'Movement date.';
COMMENT ON COLUMN bank.deposit_movements.movement_type IS 'Type: topup / withdraw / interest.';
COMMENT ON COLUMN bank.deposit_movements.amount IS 'Movement amount.';

-- view
COMMENT ON VIEW bank.v_customer_dim IS 'Customer dimension with human-readable fields (customer_name, gender, marital_status, children_cnt, salary_kzt, region/city, branch). Prefer this view in answers instead of raw UUIDs.';
COMMENT ON VIEW bank.v_loan_portfolio_by_customer IS 'Loan portfolio aggregated by customer with customer_name and demographics. Best for questions like "топ клиентов по кредитам", "кто имеет больше всего кредитов", "сумма principal по клиентам".';
COMMENT ON VIEW bank.v_loan_issuance_monthly IS 'Monthly loan issuance time series (month, loans_cnt, principal_sum). Use for charts without date parsing issues.';
COMMENT ON VIEW bank.v_customer_risk_profile IS 'Convenience view for customer risk profile: customer_name, region/city, risk score, loan count, total principal, and derived credit status.';
