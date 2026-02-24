-- Patch: rename demo customer columns to friendlier names
-- Safe to run multiple times.

DO $$
BEGIN
  -- social_status -> social_category
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='bank' AND table_name='customers' AND column_name='social_status'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='bank' AND table_name='customers' AND column_name='social_category'
  ) THEN
    EXECUTE 'ALTER TABLE bank.customers RENAME COLUMN social_status TO social_category';
  END IF;

  -- children_count -> children_cnt
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='bank' AND table_name='customers' AND column_name='children_count'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='bank' AND table_name='customers' AND column_name='children_cnt'
  ) THEN
    EXECUTE 'ALTER TABLE bank.customers RENAME COLUMN children_count TO children_cnt';
  END IF;

  -- monthly_income_kzt -> salary_kzt
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='bank' AND table_name='customers' AND column_name='monthly_income_kzt'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='bank' AND table_name='customers' AND column_name='salary_kzt'
  ) THEN
    EXECUTE 'ALTER TABLE bank.customers RENAME COLUMN monthly_income_kzt TO salary_kzt';
  END IF;
END $$;
