import { describe, expect, it } from 'vitest';
import { withOrg } from '../src/accounts.js';

/**
 * `withOrg` is the one place `app.org_id` is ever set, and therefore the hinge
 * every RLS policy turns on.
 *
 * The uuid check is not defence against injection — the value is parameterised.
 * It is defence against a caller passing something that makes every policy match
 * NO rows: a shop that looks empty rather than an error, which is the worst
 * possible way for tenant scoping to fail.
 *
 * These tests exist because the check was lost. It lived in
 * `packages/db/src/client.ts`, that module became dead code when the API moved
 * to the raw postgres driver, and the replacement in `accounts.ts` was written
 * without it. Nothing failed, because nothing tested it.
 */
describe('withOrg refuses an org id that is not a uuid', () => {
  /*
   * A stub that WORKS, deliberately.
   *
   * The first version of this file passed a bare function as the connection, so
   * a rejected call threw "sql.begin is not a function" — itself a TypeError,
   * which the assertions happily accepted. Seven of the nine tests passed with
   * the guard deleted. A stub that succeeds means the only TypeError that can
   * reach the assertion is the one the guard throws.
   */
  function connection(): { sql: never; entered: () => number } {
    let n = 0;
    // The transaction handle is itself a tagged-template function, because
    // withOrg calls tx`select set_config(...)` on it before anything else.
    const tx = async () => undefined;
    const sql = { begin: async (fn: (t: unknown) => unknown) => { n += 1; return fn(tx); } };
    return { sql: sql as never, entered: () => n };
  }
  const body = (async () => 'ok') as never;

  it.each([
    ['empty', ''],
    ['a word', 'admin'],
    ['a number', '1'],
    ['sql-ish', "' OR '1'='1"],
    ['a truncated uuid', '0be4102b-f259-4dec-88fa'],
    ['a uuid with trailing text', '0be4102b-f259-4dec-88fa-47a52a2f66e7x'],
    ['whitespace around a good one', ' 0be4102b-f259-4dec-88fa-47a52a2f66e7 '],
  ])('refuses %s', async (_label, orgId) => {
    const { sql, entered } = connection();
    await expect(withOrg(sql, orgId, body)).rejects.toThrow(TypeError);
    // And refuses it BEFORE opening a transaction.
    expect(entered()).toBe(0);
  });

  it('names the value it refused, so the log says what happened', async () => {
    await expect(withOrg(connection().sql, 'admin', body)).rejects.toThrow(/got "admin"/);
  });

  it('accepts a real uuid in either case', async () => {
    const { sql, entered } = connection();
    for (const id of ['0be4102b-f259-4dec-88fa-47a52a2f66e7', '0BE4102B-F259-4DEC-88FA-47A52A2F66E7']) {
      await expect(withOrg(sql, id, body)).resolves.toBe('ok');
    }
    expect(entered()).toBe(2);
  });
});
