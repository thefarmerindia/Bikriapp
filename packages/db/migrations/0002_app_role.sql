-- The application role.
--
-- RLS is the tenant boundary, and it is worth nothing if the application connects
-- as a superuser or as a role holding BYPASSRLS: both ignore every policy, even a
-- FORCE'd one. Connecting as the database owner is the natural default on a laptop
-- or a small VPS, which is exactly how this ships broken without anyone noticing.
--
-- Verified on 2026-09-09: with the schema fully correct — RLS enabled, FORCE'd,
-- policies carrying both USING and WITH CHECK — a superuser connection still read,
-- inserted, updated and deleted across tenants. Isolation was zero. See
-- docs/HISTORY.md.
--
-- So: the app connects as `myshop_app`, which is NOSUPERUSER NOBYPASSRLS and does
-- not own the tables. Migrations still run as the owner.

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'myshop_app') THEN
    CREATE ROLE myshop_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
END
$$;

-- Read/write on the data, and nothing structural. The role cannot DROP a policy
-- or ALTER a table, so a compromised application credential cannot disable its own
-- isolation.
GRANT USAGE ON SCHEMA public TO myshop_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO myshop_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO myshop_app;

-- Tables added by later migrations must be covered automatically. Forgetting a
-- grant would only break the app loudly; forgetting is still not acceptable.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO myshop_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO myshop_app;
