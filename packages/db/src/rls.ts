/**
 * The tenant boundary.
 *
 * The application does NOT rely on remembering `WHERE org_id = ?`. Postgres
 * decides which rows a query can see, so the difference is between "we will
 * remember to filter" and "we cannot forget to filter". ADR-002.
 */

/**
 * Every tenant-owned table. Single source of truth: the migration generates
 * policies from this list, and tools/rls-audit.ts proves the database matches it.
 *
 * `users` is deliberately absent — one person may work at several orgs, so it is
 * global and reachable only through `memberships`, which IS scoped.
 * `tax_rates` is absent because rates are public reference data shared by all
 * tenants; it carries no org_id and holds nothing tenant-specific.
 */
export const TENANT_TABLES = [
  'stores',
  'stock_locations',
  'memberships',
  'items',
  'stock_ledger',
  'stock_levels',
  'invoice_series',
  'invoice_number_blocks',
  'invoices',
  'invoice_lines',
  'parties',
  'khata_entries',
  'audit_log',
  'sync_commands',
  'subscription_events',
] as const;

/**
 * Tables that are intentionally global. The audit checks this list is honoured.
 *
 * `sessions` carries an `org_id` but must NOT be tenant-scoped: it is read to
 * discover which org the caller is in, before `app.org_id` can be set. An RLS
 * policy on it would make signing in impossible. It is protected instead by the
 * token being unguessable and stored only as a hash.
 */
export const GLOBAL_TABLES = ['users', 'tax_rates', 'orgs', 'sessions'] as const;

export type TenantTable = (typeof TENANT_TABLES)[number];

/**
 * FORCE matters. Without it the table OWNER bypasses the policy — which is exactly
 * the case when the application connects as owner, quietly defeating the whole
 * mechanism in the environment it is supposed to protect.
 */
/**
 * NULLIF is not decoration. Once `set_config('app.org_id', ...)` has run in a
 * session, a later read with the setting unset returns the EMPTY STRING, not NULL
 * — and `''::uuid` raises `invalid input syntax for type uuid`. The policy would
 * then crash an unscoped query instead of returning nothing.
 *
 * That still fails closed, but as a 500 rather than an empty list, and it hides a
 * genuine caller bug behind a database error. `NULLIF(..., '')` turns both "never
 * set" and "set then cleared" into NULL, and `org_id = NULL` is never true — so an
 * unscoped session sees zero rows, quietly and correctly.
 *
 * Found by the first real run of tools/rls-audit.ts. See docs/HISTORY.md.
 */
export function policySql(table: string): string {
  return `
ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;
ALTER TABLE ${table} FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS org_isolation ON ${table};
CREATE POLICY org_isolation ON ${table}
  USING      (org_id = NULLIF(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (org_id = NULLIF(current_setting('app.org_id', true), '')::uuid);`.trim();
}

/**
 * `memberships` needs one extra clause, and the reason is a genuine
 * chicken-and-egg discovered by trying to sign in:
 *
 *   to know which org a user belongs to, you must read `memberships`
 *   to read `memberships`, `app.org_id` must already be set
 *   to set it, you must know which org the user belongs to
 *
 * So a caller who has proven who they are — `app.user_id` — may always read their
 * OWN membership rows, whatever org context is set. It grants nothing else: the
 * rows are still theirs, and every other table stays strictly org-scoped.
 *
 * The alternative was a denormalised global user→org table, which would have to
 * be kept in step with `memberships` forever. One extra predicate is cheaper and
 * cannot drift.
 */
export function membershipsPolicySql(): string {
  const org = "NULLIF(current_setting('app.org_id', true), '')::uuid";
  const user = "NULLIF(current_setting('app.user_id', true), '')::uuid";
  return `
ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE memberships FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS org_isolation ON memberships;
CREATE POLICY org_isolation ON memberships
  USING      (org_id = ${org} OR user_id = ${user})
  -- Writes stay strictly org-scoped: reading your own membership is one thing,
  -- creating one for yourself in someone else's shop is quite another.
  WITH CHECK (org_id = ${org});`.trim();
}

export function allPolicySql(): string {
  return TENANT_TABLES
    .map((t) => (t === 'memberships' ? membershipsPolicySql() : policySql(t)))
    .join('\n\n');
}
