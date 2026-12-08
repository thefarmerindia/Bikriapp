import { sql } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema/index';

export type Db = PostgresJsDatabase<typeof schema>;

export function connect(url: string, options: { max?: number } = {}): {
  db: Db;
  close: () => Promise<void>;
} {
  const client = postgres(url, { max: options.max ?? 10, prepare: false });
  return { db: drizzle(client, { schema }), close: () => client.end() };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The ONE place `app.org_id` is set. It comes from the authenticated session and
 * never from a request parameter, header or body.
 *
 * `set_config(..., true)` scopes the setting to this transaction, so it dies with
 * the transaction. That is what makes it safe behind PgBouncer in transaction mode:
 * a pooled connection cannot carry one tenant's setting into another tenant's query.
 */
export async function withOrg<T>(
  db: Db,
  orgId: string,
  fn: (tx: Parameters<Parameters<Db['transaction']>[0]>[0]) => Promise<T>,
): Promise<T> {
  if (!UUID.test(orgId)) {
    // Not defence against injection — set_config is parameterised — but against a
    // caller passing something that would silently widen the policy to no rows.
    throw new TypeError(`org id must be a uuid, got "${orgId}"`);
  }
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.org_id', ${orgId}, true)`);
    return fn(tx);
  });
}
