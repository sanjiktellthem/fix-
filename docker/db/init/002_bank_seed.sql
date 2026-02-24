-- 002_bank_seed.sql
-- Fills the `bank` schema with synthetic data (no personal data).
-- Target scale: ~100k customers (as required by the user's TЗ).
--
-- Notes
-- - The script is designed to be reasonably fast to initialize on a typical laptop.
-- - Randomness is seeded for repeatability.
-- - If you want a smaller dataset, reduce CUSTOMER_N in the first CTE.

BEGIN;

SELECT setseed(0.42);

-- -------------------------
-- Regions & Cities (Kazakhstan)
-- -------------------------
INSERT INTO bank.regions(region_name) VALUES
  ('Abai Region'),
  ('Akmola Region'),
  ('Aktobe Region'),
  ('Almaty Region'),
  ('Atyrau Region'),
  ('East Kazakhstan Region'),
  ('Jambyl Region'),
  ('Jetisu Region'),
  ('Karaganda Region'),
  ('Kostanay Region'),
  ('Kyzylorda Region'),
  ('Mangystau Region'),
  ('North Kazakhstan Region'),
  ('Pavlodar Region'),
  ('Turkistan Region'),
  ('Ulytau Region'),
  ('West Kazakhstan Region'),
  ('Astana'),
  ('Almaty'),
  ('Shymkent')
ON CONFLICT DO NOTHING;

-- Cities list (subset, enough for dashboards)
WITH r AS (SELECT region_id, region_name FROM bank.regions)
INSERT INTO bank.cities(city_name, region_id)
SELECT * FROM (
  VALUES
    ('Astana',  (SELECT region_id FROM r WHERE region_name='Astana')),
    ('Almaty',  (SELECT region_id FROM r WHERE region_name='Almaty')),
    ('Shymkent',(SELECT region_id FROM r WHERE region_name='Shymkent')),
    ('Karaganda', (SELECT region_id FROM r WHERE region_name='Karaganda Region')),
    ('Temirtau',  (SELECT region_id FROM r WHERE region_name='Karaganda Region')),
    ('Aktobe',    (SELECT region_id FROM r WHERE region_name='Aktobe Region')),
    ('Atyrau',    (SELECT region_id FROM r WHERE region_name='Atyrau Region')),
    ('Kostanay',  (SELECT region_id FROM r WHERE region_name='Kostanay Region')),
    ('Pavlodar',  (SELECT region_id FROM r WHERE region_name='Pavlodar Region')),
    ('Petropavl', (SELECT region_id FROM r WHERE region_name='North Kazakhstan Region')),
    ('Oral',      (SELECT region_id FROM r WHERE region_name='West Kazakhstan Region')),
    ('Ust-Kamenogorsk', (SELECT region_id FROM r WHERE region_name='East Kazakhstan Region')),
    ('Semey',     (SELECT region_id FROM r WHERE region_name='Abai Region')),
    ('Taldykorgan',(SELECT region_id FROM r WHERE region_name='Jetisu Region')),
    ('Taraz',     (SELECT region_id FROM r WHERE region_name='Jambyl Region')),
    ('Kyzylorda', (SELECT region_id FROM r WHERE region_name='Kyzylorda Region')),
    ('Aktau',     (SELECT region_id FROM r WHERE region_name='Mangystau Region')),
    ('Turkistan', (SELECT region_id FROM r WHERE region_name='Turkistan Region')),
    ('Zhezkazgan',(SELECT region_id FROM r WHERE region_name='Ulytau Region')),
    ('Kapshagay', (SELECT region_id FROM r WHERE region_name='Almaty Region'))
) AS v(city_name, region_id)
ON CONFLICT DO NOTHING;

-- -------------------------
-- Branches: 1–3 per city (more for Astana/Almaty)
-- -------------------------
WITH c AS (
  SELECT city_id, city_name, region_id
  FROM bank.cities
), base AS (
  SELECT
    c.city_id,
    c.city_name,
    c.region_id,
    CASE
      WHEN c.city_name IN ('Astana','Almaty') THEN 3
      WHEN c.city_name IN ('Shymkent','Karaganda','Aktobe') THEN 2
      ELSE 1
    END AS n
  FROM c
)
INSERT INTO bank.branches(branch_code, branch_name, region_id, city_id, address, opened_at)
SELECT
  'BR-' || lpad((row_number() OVER ())::text, 4, '0') AS branch_code,
  'Branch ' || b.city_name || ' #' || gs AS branch_name,
  b.region_id,
  b.city_id,
  'Address ' || b.city_name || ', ' || (10 + (random()*190)::int) || ' st.' AS address,
  (date '2005-01-01' + (random()*7000)::int) AS opened_at
FROM base b
JOIN LATERAL generate_series(1, b.n) gs ON TRUE;

-- -------------------------
-- Customers: 100,000
-- -------------------------
WITH params AS (
  SELECT 100000::int AS customer_n
), b AS (
  -- IMPORTANT: branch pick MUST be correlated per customer.
  -- A common pattern `JOIN LATERAL (SELECT ... OFFSET random() ...)` can be
  -- optimized by Postgres into a *single* branch selection for the entire
  -- INSERT, which results in all customers landing in the same region/city.
  --
  -- We avoid that by assigning a deterministic row_number to each branch and
  -- mapping customer_no -> branch via modulo.
  SELECT
    branch_id,
    region_id,
    city_id,
    row_number() OVER (ORDER BY branch_id) AS rn,
    count(*) OVER () AS n
  FROM bank.branches
), gen AS (
  SELECT gs AS customer_no
  FROM params, generate_series(1, (SELECT customer_n FROM params)) gs
)
INSERT INTO bank.customers(
  customer_no, segment, branch_id, region_id, city_id, created_at,
  first_name, last_name, gender, age, marital_status, social_category, children_cnt,
  income_band, salary_kzt, risk_score, kyc_level, is_active
)
SELECT
  s.customer_no,
  s.segment,
  s.branch_id,
  s.region_id,
  s.city_id,
  s.created_at,
  s.first_name,
  s.last_name,
  s.gender,
  s.age,
  s.marital_status,
  s.social_category,
  s.children_cnt,
  s.income_band,
  CASE s.income_band
    WHEN 'low' THEN (150000 + (random()*150000))::numeric(12,2)
    WHEN 'mid' THEN (300000 + (random()*300000))::numeric(12,2)
    WHEN 'high' THEN (600000 + (random()*600000))::numeric(12,2)
    ELSE (1200000 + (random()*1800000))::numeric(12,2)
  END AS salary_kzt,
  s.risk_score,
  s.kyc_level,
  s.is_active
FROM (
  SELECT
    g.customer_no,
    CASE
      WHEN random() < 0.85 THEN 'individual'
      WHEN random() < 0.97 THEN 'sme'
      ELSE 'corporate'
    END AS segment,
    b.branch_id,
    b.region_id,
    b.city_id,
    now() - ((random()*1095)::int || ' days')::interval - ((random()*86400)::int || ' seconds')::interval AS created_at,
    gnd.gender,
    fn.first_name,
    ln.last_name,
    18 + (random()*57)::int AS age,
    ms.marital_status,
    CASE
      WHEN (18 + (random()*57)::int) < 23 AND random() < 0.50 THEN 'студент'
      WHEN (18 + (random()*57)::int) >= 60 THEN 'пенсионер'
      WHEN random() < 0.12 THEN 'самозанятый'
      WHEN random() < 0.05 THEN 'безработный'
      ELSE 'работает'
    END AS social_category,
    cc.children_cnt,
    CASE
      WHEN random() < 0.30 THEN 'low'
      WHEN random() < 0.70 THEN 'mid'
      WHEN random() < 0.92 THEN 'high'
      ELSE 'very_high'
    END AS income_band,
    300 + (random()*550)::int AS risk_score,
    CASE
      WHEN random() < 0.25 THEN 'basic'
      WHEN random() < 0.85 THEN 'standard'
      ELSE 'enhanced'
    END AS kyc_level,
    (random() > 0.03) AS is_active
  FROM gen g
  JOIN b ON b.rn = ((g.customer_no - 1) % b.n) + 1
  CROSS JOIN LATERAL (
    SELECT CASE WHEN random() < 0.52 THEN 'M' ELSE 'F' END AS gender
  ) gnd
  CROSS JOIN LATERAL (
    SELECT CASE
      WHEN gnd.gender = 'M' THEN (ARRAY['Андрей','Сергей','Дмитрий','Алексей','Иван','Никита','Марат','Руслан','Ержан','Алихан','Тимур','Арман','Айдар','Жасулан','Канат','Владимир','Максим','Павел','Антон','Олег','Роман','Илья','Кирилл','Евгений','Артем','Данияр','Нурсултан','Бекзат','Саян','Бауыржан'])[1 + floor(random()*30)::int]
      ELSE (ARRAY['Алина','Айгерим','Мария','Ольга','Елена','София','Дана','Диана','Жанеля','Аружан','Виктория','Кристина','Анна','Анастасия','Екатерина','Дарья','Полина','Юлия','Камила','Асель','Мадина','Жанар','Сауле','Гульназ','Зарина','Салтанат','Амина','Милана','Лейла','Айсулу'])[1 + floor(random()*30)::int]
    END AS first_name
  ) fn
  CROSS JOIN LATERAL (
    SELECT (ARRAY['Иванов','Петров','Сидоров','Смирнов','Кузнецов','Попов','Соколов','Морозов','Волков','Лебедев','Новиков','Федоров','Михайлов','Орлов','Макаров','Алиев','Сериков','Нурбеков','Тлеубаев','Жумабаев','Касымов','Турсынов','Есенов','Садыков','Муратов','Ахметов','Байжанов','Исмаилов','Назаров','Ермеков'])[1 + floor(random()*30)::int] AS last_name
  ) ln
  CROSS JOIN LATERAL (
    SELECT CASE
      WHEN random() < 0.35 THEN 'холост/не замужем'
      WHEN random() < 0.78 THEN 'женат/замужем'
      WHEN random() < 0.95 THEN 'разведен(а)'
      ELSE 'вдовец/вдова'
    END AS marital_status
  ) ms
  CROSS JOIN LATERAL (
    SELECT CASE
      WHEN ms.marital_status = 'холост/не замужем' THEN 0
      ELSE (floor(random()*4))::int
    END AS children_cnt
  ) cc
) s;

-- A deterministic demo persona (so you can ask: "Сколько детей у Андрея?" etc.)
INSERT INTO bank.customers(
  customer_no, segment, branch_id, region_id, city_id, created_at,
  first_name, last_name, gender, age, marital_status, social_category, children_cnt,
  income_band, salary_kzt, risk_score, kyc_level, is_active
)
VALUES (
  1000000001,
  'individual',
  1,
  1,
  1,
  now() - interval '120 days',
  'Андрей',
  'Иванов',
  'M',
  34,
  'женат/замужем',
  'работает',
  2,
  'high',
  650000,
  620,
  'standard',
  true
)
ON CONFLICT (customer_no) DO NOTHING;

-- -------------------------
-- Current accounts: exactly 1 per customer
-- -------------------------
INSERT INTO bank.current_accounts(customer_id, iban, opened_at, status)
SELECT
  c.customer_id,
  'KZ' || lpad((c.customer_no % 100)::text, 2, '0') || lpad(c.customer_no::text, 18, '0') AS iban,
  (c.created_at::date + (random()*60)::int) AS opened_at,
  CASE
    WHEN random() < 0.94 THEN 'active'
    WHEN random() < 0.98 THEN 'blocked'
    ELSE 'closed'
  END AS status
FROM bank.customers c;

-- Balance snapshots: last 24 monthly snapshots per account
WITH a AS (
  SELECT account_id, opened_at FROM bank.current_accounts
), months AS (
  SELECT (date_trunc('month', now())::date - (gs || ' months')::interval)::date AS as_of_date
  FROM generate_series(0, 23) gs
)
INSERT INTO bank.account_balance_snapshot(as_of_date, account_id, balance)
SELECT
  m.as_of_date,
  a.account_id,
  round((
    CASE
      WHEN random() < 0.15 THEN random()*20000
      WHEN random() < 0.75 THEN 10000 + random()*250000
      ELSE 50000 + random()*2000000
    END
  )::numeric, 2) AS balance
FROM a
JOIN months m ON m.as_of_date >= date_trunc('month', a.opened_at)::date;

-- -------------------------
-- Cards: ~70% customers have 1 card
-- -------------------------
INSERT INTO bank.cards(customer_id, account_id, card_type, product, issued_at, status, masked_pan)
SELECT
  c.customer_id,
  ca.account_id,
  CASE WHEN random() < 0.92 THEN 'debit' ELSE 'credit' END AS card_type,
  CASE
    WHEN c.segment='corporate' THEN 'business'
    WHEN random() < 0.65 THEN 'classic'
    WHEN random() < 0.90 THEN 'gold'
    ELSE 'platinum'
  END AS product,
  (ca.opened_at + (random()*30)::int) AS issued_at,
  CASE
    WHEN random() < 0.93 THEN 'active'
    WHEN random() < 0.98 THEN 'blocked'
    ELSE 'expired'
  END AS status,
  '**** **** **** ' || lpad((1000 + (random()*8999)::int)::text, 4, '0') AS masked_pan
FROM bank.customers c
JOIN bank.current_accounts ca ON ca.customer_id = c.customer_id
WHERE random() < 0.70;

-- Card transactions: ~20 txns per card across last 90 days
WITH card_base AS (
  SELECT card_id, customer_id FROM bank.cards
), city_pick AS (
  SELECT city_id FROM bank.cities
), mcc_map AS (
  SELECT * FROM (
    VALUES
      (5411,'grocery'),
      (5812,'restaurants'),
      (5912,'pharmacy'),
      (5311,'department_store'),
      (4111,'transport'),
      (5541,'fuel'),
      (5732,'electronics'),
      (4814,'telecom'),
      (7995,'entertainment'),
      (6536,'p2p')
  ) AS t(mcc, merchant_category)
)
INSERT INTO bank.card_transactions(card_id, txn_ts, city_id, channel, mcc, merchant_category, amount, direction, status, is_fraud)
SELECT
  cb.card_id,
  now() - ((random()*90)::int || ' days')::interval - ((random()*86400)::int || ' seconds')::interval AS txn_ts,
  (SELECT city_id FROM city_pick OFFSET (random()*(SELECT count(*) FROM city_pick))::int LIMIT 1) AS city_id,
  (ARRAY['pos','ecom','atm','p2p'])[1 + (random()*3)::int] AS channel,
  mm.mcc,
  mm.merchant_category,
  round((
    CASE
      WHEN mm.merchant_category='fuel' THEN 3000 + random()*25000
      WHEN mm.merchant_category='electronics' THEN 15000 + random()*250000
      WHEN mm.merchant_category='department_store' THEN 5000 + random()*120000
      WHEN mm.merchant_category='p2p' THEN 2000 + random()*120000
      ELSE 800 + random()*40000
    END
  )::numeric, 2) AS amount,
  'debit' AS direction,
  CASE WHEN random() < 0.96 THEN 'approved' ELSE 'declined' END AS status,
  (random() < 0.004) AS is_fraud
FROM card_base cb
JOIN LATERAL generate_series(1, 20) gs ON TRUE
JOIN LATERAL (
  SELECT mcc, merchant_category FROM mcc_map OFFSET (random()*(SELECT count(*) FROM mcc_map))::int LIMIT 1
) mm ON TRUE;

-- -------------------------
-- Mobile sessions: ~5 sessions per customer across last 60 days
-- -------------------------
INSERT INTO bank.mobile_sessions(customer_id, started_ts, ended_ts, device_os, app_version, events_cnt, is_crash)
SELECT
  c.customer_id,
  s.started_ts,
  s.started_ts + ((3 + (random()*25)::int) || ' minutes')::interval AS ended_ts,
  CASE WHEN random() < 0.76 THEN 'android' ELSE 'ios' END AS device_os,
  'v' || (3 + (random()*4)::int) || '.' || (random()*10)::int || '.' || (random()*20)::int AS app_version,
  5 + (random()*120)::int AS events_cnt,
  (random() < 0.006) AS is_crash
FROM bank.customers c
JOIN LATERAL (
  SELECT now() - ((random()*60)::int || ' days')::interval - ((random()*86400)::int || ' seconds')::interval AS started_ts
  FROM generate_series(1, 5)
) s ON TRUE;

-- -------------------------
-- Loans: ~55% customers have 1–3 loans
-- -------------------------
WITH base AS (
  SELECT customer_id, branch_id, created_at::date AS created_d, risk_score, segment
  FROM bank.customers
  WHERE random() < 0.55
), expanded AS (
  SELECT
    b.customer_id,
    b.branch_id,
    (b.created_d + (random()*720)::int) AS issued_at,
    b.risk_score,
    b.segment,
    (CASE
      WHEN b.segment='corporate' THEN 'business'
      WHEN random() < 0.60 THEN 'cash'
      WHEN random() < 0.85 THEN 'auto'
      ELSE 'mortgage'
    END) AS product
  FROM base b
  JOIN LATERAL generate_series(1, 1 + (random()*2)::int) gs ON TRUE
)
INSERT INTO bank.loans(customer_id, branch_id, issued_at, product, principal, interest_rate, term_months, status, closed_at)
SELECT
  customer_id,
  branch_id,
  issued_at,
  product,
  CASE product
    WHEN 'cash' THEN round((150000 + random()*2500000)::numeric, 2)
    WHEN 'auto' THEN round((1200000 + random()*9000000)::numeric, 2)
    WHEN 'mortgage' THEN round((7000000 + random()*40000000)::numeric, 2)
    ELSE round((2000000 + random()*60000000)::numeric, 2)
  END AS principal,
  round((
    CASE
      WHEN product IN ('mortgage') THEN 10.0
      WHEN product IN ('auto') THEN 14.0
      WHEN product IN ('business') THEN 16.0
      ELSE 18.0
    END
    + (risk_score - 300) * 0.01  -- higher risk_score => slightly higher rate
    + random()*1.2
  )::numeric, 2) AS interest_rate,
  CASE product
    WHEN 'cash' THEN 12 + (random()*48)::int
    WHEN 'auto' THEN 24 + (random()*60)::int
    WHEN 'mortgage' THEN 120 + (random()*180)::int
    ELSE 12 + (random()*84)::int
  END AS term_months,
  CASE
    WHEN random() < 0.06 THEN 'default'
    WHEN random() < 0.25 THEN 'closed'
    WHEN random() < 0.30 THEN 'restructured'
    ELSE 'active'
  END AS status,
  NULL::date
FROM expanded;

UPDATE bank.loans
SET closed_at = issued_at + ((term_months * (30 + (random()*50)) / 100)::int || ' months')::interval
WHERE status='closed';

-- Loan payments: up to 12 monthly payments per loan (keeps init time reasonable)
WITH lb AS (
  SELECT loan_id, issued_at, COALESCE(closed_at, current_date) AS end_d, principal, term_months, status
  FROM bank.loans
), sched AS (
  SELECT
    lb.loan_id,
    (lb.issued_at + (gs || ' months')::interval)::date AS due_d,
    lb.end_d,
    lb.principal,
    lb.term_months,
    lb.status
  FROM lb
  JOIN LATERAL generate_series(1, LEAST(lb.term_months, 12)) gs ON TRUE
)
INSERT INTO bank.loan_payments(loan_id, paid_at, amount, is_late, days_late)
SELECT
  loan_id,
  (due_d + (random()*10)::int) AS paid_at,
  round((principal / NULLIF(term_months,0) * (0.75 + random()*0.7))::numeric, 2) AS amount,
  CASE
    WHEN status='default' THEN (random() < 0.45)
    WHEN status='restructured' THEN (random() < 0.20)
    ELSE (random() < 0.10)
  END AS is_late,
  CASE
    WHEN status='default' THEN (random()*90)::int
    WHEN status='restructured' THEN (random()*40)::int
    ELSE (random()*20)::int
  END AS days_late
FROM sched
WHERE due_d <= end_d;

-- -------------------------
-- Deposits: ~40% customers have 1 deposit
-- -------------------------
INSERT INTO bank.deposits(customer_id, opened_at, maturity_date, amount, rate, status)
SELECT
  c.customer_id,
  (c.created_at::date + (random()*180)::int) AS opened_at,
  (c.created_at::date + (365 + (random()*720)::int)) AS maturity_date,
  round((
    CASE
      WHEN c.segment='corporate' THEN 5000000 + random()*150000000
      WHEN c.segment='sme' THEN 1000000 + random()*35000000
      ELSE 100000 + random()*12000000
    END
  )::numeric, 2) AS amount,
  round((8.0 + random()*7.0)::numeric, 2) AS rate,
  CASE WHEN random() < 0.82 THEN 'active' ELSE 'closed' END AS status
FROM bank.customers c
WHERE random() < 0.40;

-- Deposit movements: 0–6 per deposit
WITH d AS (
  SELECT deposit_id, opened_at, maturity_date, amount
  FROM bank.deposits
)
INSERT INTO bank.deposit_movements(deposit_id, ts, movement_type, amount)
SELECT
  d.deposit_id,
  (d.opened_at + (random() * GREATEST(1, (d.maturity_date - d.opened_at)))::int) AS ts,
  mt.movement_type,
  round((
    CASE mt.movement_type
      WHEN 'topup' THEN 50000 + random()*2000000
      WHEN 'withdraw' THEN -(50000 + random()*2000000)
      ELSE 1000 + random()*50000
    END
  )::numeric, 2) AS amount
FROM d
JOIN LATERAL generate_series(1, (random()*6)::int) gs ON TRUE
JOIN LATERAL (
  SELECT (ARRAY['topup','withdraw','interest'])[1 + (random()*2)::int] AS movement_type
) mt ON TRUE;

COMMIT;

ANALYZE bank.customers;
ANALYZE bank.loans;
ANALYZE bank.card_transactions;
ANALYZE bank.account_balance_snapshot;
