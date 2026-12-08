/**
 * Subscriptions, from the operator's side.
 *
 * Payment is by link with no auto-renewal: an owner pays, and a person confirms
 * it. That confirmation is this script rather than an HTTP endpoint, on purpose
 * — an endpoint that can grant paid time needs an authorisation model of its
 * own, and the cheapest way to get that wrong is to build it before it is
 * needed. This runs on the server, as the operator, over SSH.
 *
 * When a payment provider is added, its webhook calls the same `recordPayment`
 * and writes the same ledger rows. The seam is deliberately this thin.
 *
 *   pnpm --filter @myshop/api sub list
 *   pnpm --filter @myshop/api sub show   <shop email or org id>
 *   pnpm --filter @myshop/api sub pay    <shop> <plan> <rupees> [--ref UTR123] [--note "..."]
 *   pnpm --filter @myshop/api sub refund <shop> <rupees> --ref <original ref> --note "why"
 */

import postgres from 'postgres';
import {
  billingDayOf, daysRemaining, effectiveStatus, format, paise, planOf,
  type Subscription,
} from '@myshop/domain';
import { fileURLToPath } from 'node:url';
import { dotenv } from './env.js';
import { recordPayment } from './accounts.js';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));

let sql: postgres.Sql;

interface OrgRow {
  id: string; legal_name: string; plan: string;
  sub_status: string; current_period_end: Date | null; owner_email: string | null;
}

/** Accepts an org id or the owner's email, because nobody remembers a UUID. */
async function findOrg(needle: string): Promise<OrgRow> {
  const rows = await sql<OrgRow[]>`
    SELECT o.id, o.legal_name, o.plan, o.sub_status, o.current_period_end,
           (SELECT u.email FROM memberships m
              JOIN users u ON u.id = m.user_id
             WHERE m.org_id = o.id AND m.role = 'OWNER' AND m.revoked_at IS NULL
             ORDER BY m.created_at LIMIT 1) AS owner_email
    FROM orgs o
    WHERE o.id::text = ${needle}
       OR EXISTS (SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id
                   WHERE m.org_id = o.id AND lower(u.email) = lower(${needle}))`;

  if (rows.length === 0) throw new Error(`No shop matches "${needle}".`);
  // Refusing an ambiguous match rather than picking one: this grants paid time.
  if (rows.length > 1) throw new Error(`"${needle}" matches ${rows.length} shops. Use the org id.`);
  return rows[0]!;
}

function subOf(org: OrgRow): Subscription {
  return {
    planId: org.plan,
    status: org.sub_status as Subscription['status'],
    currentPeriodEnd: org.current_period_end?.toISOString() ?? null,
  };
}

function describe(org: OrgRow): string {
  const sub = subOf(org);
  const live = effectiveStatus(sub);
  const days = daysRemaining(sub);
  // billingDayOf, not toISOString: the column is midnight IST, which is 18:30
  // UTC the DAY BEFORE, so slicing the ISO string prints yesterday. The domain
  // was always right about this; only the display was not.
  const when = org.current_period_end === null
    ? 'never expires'
    : `${billingDayOf(org.current_period_end.toISOString())} (${days} days)`;
  // The DERIVED status, flagged when the stored column disagrees — that gap is
  // the whole reason status is computed rather than read.
  const stale = live !== org.sub_status ? `  [row says "${org.sub_status}"]` : '';
  return `${org.legal_name.padEnd(24)} ${String(org.owner_email ?? '—').padEnd(30)} `
    + `${org.plan.padEnd(10)} ${live.padEnd(9)} ${when}${stale}`;
}

async function main(): Promise<void> {
  await dotenv({ cwd: ROOT });
  /*
   * The ADMIN connection, deliberately.
   *
   * An operator tool's whole job is to see ACROSS tenants — to list every shop
   * and find one by its owner's email. The application role is
   * NOSUPERUSER NOBYPASSRLS precisely so it cannot do that, and under it the
   * memberships lookup below returns nothing at all rather than failing, which
   * is RLS working correctly.
   *
   * This is the one context where crossing that line is the point. It runs on
   * the server, by hand, by whoever owns the box. Nothing serving HTTP requests
   * may ever use this URL.
   */
  const url = process.env['ADMIN_DATABASE_URL'] ?? process.env['DATABASE_URL'];
  if (url === undefined || url === '') {
    throw new Error('Set ADMIN_DATABASE_URL (preferred) or DATABASE_URL.');
  }
  sql = postgres(url, { max: 2, prepare: false });

  const [cmd, ...rest] = process.argv.slice(2);

  if (cmd === 'list') {
    const rows = await sql<OrgRow[]>`
      SELECT o.id, o.legal_name, o.plan, o.sub_status, o.current_period_end,
             (SELECT u.email FROM memberships m
                JOIN users u ON u.id = m.user_id
               WHERE m.org_id = o.id AND m.role = 'OWNER' AND m.revoked_at IS NULL
               ORDER BY m.created_at LIMIT 1) AS owner_email
      FROM orgs o ORDER BY o.created_at`;
    console.log(`${'SHOP'.padEnd(24)} ${'OWNER'.padEnd(30)} ${'PLAN'.padEnd(10)} ${'STATUS'.padEnd(9)} PERIOD ENDS`);
    for (const r of rows) console.log(describe(r));
    console.log(`\n${rows.length} shop(s).`);
    return;
  }

  if (cmd === 'show') {
    const org = await findOrg(rest[0] ?? '');
    console.log(describe(org));
    const events = await sql<{
      event_time: Date; kind: string; plan: string; amount_paise: string;
      provider: string; provider_ref: string | null; note: string;
    }[]>`
      SELECT event_time, kind, plan, amount_paise, provider, provider_ref, note
      FROM subscription_events WHERE org_id = ${org.id}
      ORDER BY event_time DESC LIMIT 20`;
    console.log('\nLEDGER (newest first)');
    if (events.length === 0) console.log('  nothing recorded yet');
    for (const e of events) {
      console.log(
        `  ${e.event_time.toISOString().slice(0, 10)}  ${e.kind.padEnd(12)} `
        + `${e.plan.padEnd(10)} ${format(paise(BigInt(e.amount_paise))).padStart(12)}  `
        + `${e.provider}${e.provider_ref ? '/' + e.provider_ref : ''}  ${e.note}`);
    }
    return;
  }

  if (cmd === 'pay' || cmd === 'refund') {
    const [needle, ...args] = rest;
    const flag = (name: string): string | null => {
      const at = args.indexOf(`--${name}`);
      return at === -1 ? null : args[at + 1] ?? null;
    };
    const positional = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));

    const org = await findOrg(needle ?? '');
    const planId = cmd === 'pay' ? (positional[0] ?? '') : org.plan;
    const rupees = Number(cmd === 'pay' ? positional[1] : positional[0]);

    if (cmd === 'pay' && planOf(planId).id !== planId) {
      throw new Error(`"${planId}" is not a plan. One of: starter growth pro scale unlimited`);
    }
    if (!Number.isFinite(rupees) || rupees <= 0) throw new Error('Give an amount in rupees.');

    const ref = flag('ref');
    if (ref === null) {
      // A payment with no reference cannot be reconciled against a bank
      // statement later, and nothing stops it being entered twice.
      throw new Error('--ref is required: the UTR, or the provider\'s payment id.');
    }

    const amount = BigInt(Math.round(rupees * 100)) * (cmd === 'refund' ? -1n : 1n);
    const note = flag('note') ?? '';

    if (cmd === 'refund') {
      // A reversing row, never an UPDATE. The schema enforces this too.
      await sql`
        INSERT INTO subscription_events
          (org_id, kind, plan, amount_paise, provider, provider_ref, note)
        VALUES (${org.id}, 'refund', ${org.plan}, ${amount.toString()}::bigint,
                'manual', ${`refund:${ref}`}, ${note})`;
      console.log(`Refund of ${format(paise(-amount))} recorded against ${ref}.`);
      console.log('The period was NOT shortened — do that deliberately if it should be.');
      return;
    }

    const before = describe(org);
    const out = await recordPayment(sql, {
      orgId: org.id, planId, amountPaise: amount,
      provider: 'manual', providerRef: ref, note,
      actorUserId: null,
    });
    console.log(`was:  ${before}`);
    console.log(`now:  ${describe(await findOrg(org.id))}`);
    console.log(`\n${format(paise(amount))} recorded. ${out.planId} runs to ${out.currentPeriodEnd}.`);
    return;
  }

  console.log(`Usage:
  sub list
  sub show   <shop email or org id>
  sub pay    <shop> <plan> <rupees> --ref <UTR> [--note "..."]
  sub refund <shop> <rupees> --ref <original UTR> --note "why"`);
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => { if (sql !== undefined) void sql.end(); });
