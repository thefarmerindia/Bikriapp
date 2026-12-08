-- Sorts before 0000_schema.sql, which uses uuidv7() as a column default.
CREATE EXTENSION IF NOT EXISTS pg_trgm;      -- fuzzy product search (ADR-008)
CREATE EXTENSION IF NOT EXISTS btree_gist;   -- exclusion constraint on tax_rates periods
CREATE EXTENSION IF NOT EXISTS pgcrypto;     -- gen_random_uuid, per-party key encryption

-- STUB (docs/STUBS.md): Postgres 17 has no native uuidv7(). A hand-rolled one is
-- easy to get subtly wrong, so ids are generated in the application (where a tested
-- library exists) and this is only a fallback for manual inserts. It is NOT
-- time-sortable, so index locality is worse than the design assumes until we either
-- move to Postgres 18 or vendor a tested implementation.
CREATE OR REPLACE FUNCTION uuidv7() RETURNS uuid AS $$
  SELECT gen_random_uuid();
$$ LANGUAGE sql VOLATILE;
