import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { allPolicySql } from './rls';
import { loadDotenv } from './dotenv';

/**
 * Applies migrations in filename order, once each, inside a transaction.
 * Deliberately small: an opaque migration runner is a bad thing to debug at 2am
 * when the schema is the tenant boundary.
 */
loadDotenv(new URL('../../../.env', import.meta.url));

// Migrations run as the OWNER, not as the application role. myshop_app is
// deliberately NOSUPERUSER with DML grants only, so it cannot CREATE or ALTER a
// table — which is the point of it. ADMIN_DATABASE_URL is that owner connection;
// DATABASE_URL is the fallback for a setup where they are the same role.
const url = process.env['ADMIN_DATABASE_URL'] ?? process.env['DATABASE_URL'];
if (!url) {
  // No hardcoded fallback, ever. Missing config is a crash, not a silent default.
  console.error(
    'Neither ADMIN_DATABASE_URL nor DATABASE_URL is set.\n' +
    'Put them in the repo-root .env — see .env.example.',
  );
  process.exit(1);
}

const dir = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'migrations');
const sql = postgres(url, { max: 1 });

try {
  await sql`CREATE TABLE IF NOT EXISTS schema_migrations (
    name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;

  const applied = new Set(
    (await sql<{ name: string }[]>`SELECT name FROM schema_migrations`).map((r) => r.name),
  );
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();

  let ran = 0;
  for (const file of files) {
    if (applied.has(file)) continue;
    const body = await readFile(join(dir, file), 'utf8');
    await sql.begin(async (tx) => {
      await tx.unsafe(body);
      await tx`INSERT INTO schema_migrations (name) VALUES (${file})`;
    });
    console.log(`applied ${file}`);
    ran += 1;
  }
  console.log(ran === 0 ? 'no new migrations' : `${ran} migration(s) applied`);

  // Always re-applied, generated from TENANT_TABLES. Idempotent, and it means a new
  // tenant-owned table cannot ship without a policy because someone forgot to write
  // one into a migration. tools/rls-audit.ts then proves the result.
  await sql.unsafe(allPolicySql());
  console.log(`RLS policies applied to ${allPolicySql().split('CREATE POLICY').length - 1} tables`);
} finally {
  await sql.end();
}
