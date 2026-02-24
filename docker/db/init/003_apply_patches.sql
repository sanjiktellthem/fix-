-- 003_apply_patches.sql
-- Ensure optional patch scripts are applied on first init.
-- NOTE: This file runs only when the Postgres volume is created from scratch.

\echo 'Applying patch scripts (views/renames/RU views/dashboards) ...'
\i /docker/db/patch/010_views_named.sql
\i /docker/db/patch/020_rename_customer_columns.sql
\i /docker/db/patch/030_ru_views.sql
\i /docker/db/patch/030_dashboard_views_and_customer_name.sql
\i /docker/db/patch/040_ru_reports.sql
\echo 'Patch scripts applied.'
