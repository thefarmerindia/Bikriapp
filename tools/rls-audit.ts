/**
 * RLS audit — the cheapest test in the repository and the one that prevents the
 * worst possible incident.
 *
 * It does three things, in order of increasing strength:
 *   1. COVERAGE   every table with an org_id column is declared in TENANT_TABLES,
 *                 so a new table cannot ship without isolation because someone
 *                 forgot a migration.
 *   2. STRUCTURE  each of those tables has RLS enabled AND forced, with a policy
 *                 carrying both USING and WITH CHECK.
 *   3. BEHAVIOUR  with two real orgs seeded, a session scoped to one cannot read,
 *                 insert into, update or delete the other's rows.
 *
 * Exits non-zero on any failure. Runs in CI on every commit.
 */
import postgres from 'postgres';
import { GLOBAL_TABLES, TENANT_TABLES } from '../packages/db/src/rls';
import { loadDotenv } from '../packages/db/src/dotenv';

// The audit reads the same .env the API does. Without this it only ran for
// whoever had DATABASE_URL exported, so the one gate protecting tenant
// isolation was skipped by anyone who opened a new terminal.
loadDotenv(new URL('../.env', import.meta.url));

const url = process.env['DATABASE_URL'];
if (!url) {
  console.error(
    'DATABASE_URL is not set. Put it in the repo-root .env (see .env.example),\n' +
    'pointing at the myshop_app role — not a superuser, which bypasses RLS.',
  );
  process.exit(1);
}

const sql = postgres(url, { max: 1 });
const failures: string[] = [];
const fail = (m: string) => { failures.push(m); console.error(`  FAIL  ${m}`); };
const pass = (m: string) => console.log(`  ok    ${m}`);

const ORG_A = '00000000-0000-4000-8000-0000000000aa';
const ORG_B = '00000000-0000-4000-8000-0000000000bb';

/** Run a block with app.org_id set, exactly as the API does. */
async function asOrg<T>(orgId: string, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  // postgres.js types begin() as UnwrapPromiseArray<T>, which it cannot prove equals
  // T for a generic caller. It does for every non-array T we use here.
  return sql.begin(async (tx) => {
    await tx`select set_config('app.org_id', ${orgId}, true)`;
    return fn(tx);
  }) as Promise<T>;
}

try {
  // ---- 0. The connecting role ---------------------------------------------
  //
  // Checked FIRST, and fatally, because everything after it is meaningless
  // otherwise: a superuser or a BYPASSRLS role ignores every policy, including a
  // FORCE'd one. Without this check the audit reports five confusing behavioural
  // failures and the reader goes hunting for a bug in the policies, which are
  // fine. This happened on the first real run — see docs/HISTORY.md.
  console.log('role — the connection must be subject to RLS at all');
  const who = await sql<{ role: string; super: boolean; bypass: boolean }[]>`
    SELECT current_user AS role, rolsuper AS "super", rolbypassrls AS bypass
    FROM pg_roles WHERE rolname = current_user`;
  const role = who[0];
  if (!role) {
    fail('cannot identify the connecting role');
  } else if (role.super || role.bypass) {
    fail(
      `connected as "${role.role}", which ${role.super ? 'is a SUPERUSER' : 'holds BYPASSRLS'} ` +
      'and therefore ignores every policy. Tenant isolation is NOT in effect. ' +
      'Point DATABASE_URL at the myshop_app role (migrations/0002_app_role.sql).',
    );
    console.error('\nStopping: no isolation result from this connection is meaningful.\n');
    process.exit(1);
  } else {
    pass(`connected as "${role.role}" — not a superuser, no BYPASSRLS`);
  }

  // ---- 1. Coverage ---------------------------------------------------------
  console.log('\ncoverage — every org_id table is declared');
  const withOrgId = (
    await sql<{ table_name: string }[]>`
      SELECT c.table_name FROM information_schema.columns c
      JOIN information_schema.tables t
        ON t.table_name = c.table_name AND t.table_schema = c.table_schema
      WHERE c.table_schema = 'public' AND c.column_name = 'org_id' AND t.table_type = 'BASE TABLE'`
  ).map((r) => r.table_name);

  const declared = new Set<string>(TENANT_TABLES);
  const globals = new Set<string>(GLOBAL_TABLES);
  for (const t of withOrgId) {
    if (declared.has(t)) continue;
    if (globals.has(t)) {
      // Declared global on purpose. `sessions` is read before app.org_id can be
      // set, so a policy on it would make signing in impossible.
      pass(`"${t}" has org_id but is declared global — allowed, by name`);
      continue;
    }
    fail(`table "${t}" has an org_id column but is not in TENANT_TABLES — it has no policy`);
  }
  for (const t of TENANT_TABLES) {
    if (!withOrgId.includes(t)) fail(`TENANT_TABLES lists "${t}" but it has no org_id column`);
  }

  if (failures.length === 0) pass(`${withOrgId.length} tenant tables, all declared`);

  // ---- 2. Structure --------------------------------------------------------
  console.log('\nstructure — RLS enabled, forced, and both clauses present');
  const rel = await sql<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }[]>`
    SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
    WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'`;
  const relByName = new Map(rel.map((r) => [r.relname, r]));

  const policies = await sql<{ tablename: string; qual: string | null; with_check: string | null }[]>`
    SELECT tablename, qual, with_check FROM pg_policies WHERE schemaname = 'public'`;
  const policyByTable = new Map(policies.map((p) => [p.tablename, p]));

  for (const t of TENANT_TABLES) {
    const r = relByName.get(t);
    if (!r) { fail(`table "${t}" does not exist`); continue; }
    if (!r.relrowsecurity) fail(`"${t}" does not have ROW LEVEL SECURITY enabled`);
    // Without FORCE the table owner bypasses the policy — which is exactly the
    // case when the application connects as owner.
    if (!r.relforcerowsecurity) fail(`"${t}" has RLS but not FORCE — the owner bypasses it`);
    const p = policyByTable.get(t);
    if (!p) { fail(`"${t}" has no policy`); continue; }
    if (!p.qual) fail(`"${t}" policy has no USING clause — reads are unrestricted`);
    if (!p.with_check) fail(`"${t}" policy has no WITH CHECK clause — writes are unrestricted`);
  }
  pass(`${TENANT_TABLES.length} tables checked`);

  // ---- 3. Behaviour --------------------------------------------------------
  //
  // Seeded THROUGH RLS rather than around it. An earlier version disabled
  // row_security to set up, which a non-superuser cannot do — and a setup step
  // that needs superuser is a setup step that never exercises the real path.
  // `orgs` is deliberately not tenant-scoped, so it seeds directly.
  console.log('\nbehaviour — one org cannot touch another');

  const cleanup = async () => {
    for (const org of [ORG_A, ORG_B]) {
      await asOrg(org, (tx) => tx`DELETE FROM stores WHERE org_id = ${org}`);
    }
    await sql`DELETE FROM orgs WHERE id IN (${ORG_A}, ${ORG_B})`;
  };

  await cleanup();
  await sql`INSERT INTO orgs (id, legal_name) VALUES (${ORG_A}, 'Audit A'), (${ORG_B}, 'Audit B')`;
  await asOrg(ORG_A, (tx) => tx`INSERT INTO stores (org_id, name) VALUES (${ORG_A}, 'A store')`);
  await asOrg(ORG_B, (tx) => tx`INSERT INTO stores (org_id, name) VALUES (${ORG_B}, 'B store')`);

  const visible = await asOrg(ORG_A, (tx) => tx<{ org_id: string }[]>`SELECT org_id FROM stores`);
  if (visible.length !== 1 || visible[0]?.org_id !== ORG_A) {
    fail(`org A sees ${visible.length} store rows, expected exactly its own 1`);
  } else {
    pass('cross-tenant SELECT returns only own rows');
  }

  // A write claiming another tenant's org_id must be refused by WITH CHECK.
  let insertRefused = false;
  try {
    await asOrg(ORG_A, (tx) => tx`INSERT INTO stores (org_id, name) VALUES (${ORG_B}, 'smuggled')`);
  } catch {
    insertRefused = true;
  }
  insertRefused ? pass('cross-tenant INSERT refused') : fail('cross-tenant INSERT was ALLOWED');

  const updated = await asOrg(ORG_A, (tx) =>
    tx`UPDATE stores SET name = 'hijacked' WHERE org_id = ${ORG_B}`);
  updated.count === 0
    ? pass('cross-tenant UPDATE affects 0 rows')
    : fail(`cross-tenant UPDATE modified ${updated.count} rows`);

  const deleted = await asOrg(ORG_A, (tx) => tx`DELETE FROM stores WHERE org_id = ${ORG_B}`);
  deleted.count === 0
    ? pass('cross-tenant DELETE affects 0 rows')
    : fail(`cross-tenant DELETE removed ${deleted.count} rows`);

  // With app.org_id unset, current_setting(...) returns NULL and `org_id = NULL`
  // is never true — so an unscoped session must see nothing. Fails closed.
  const unscoped = await sql<{ n: string }[]>`SELECT count(*) AS n FROM stores`;
  unscoped[0]?.n === '0'
    ? pass('unscoped session sees nothing (fails closed)')
    : fail(`unscoped session saw ${unscoped[0]?.n} rows`);

  await cleanup();
} finally {
  await sql.end();
}

console.log(
  failures.length === 0
    ? '\nRLS audit passed.\n'
    : `\nRLS audit FAILED with ${failures.length} problem(s).\n`,
);
process.exit(failures.length === 0 ? 0 : 1);
