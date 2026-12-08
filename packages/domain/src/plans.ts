/**
 * Subscription plans.
 *
 * A plan is a daily invoice allowance for an organisation, checked SERVER-side
 * on save (the client never decides what may be billed). The limit is per day,
 * counted in the shop's local day — for an Indian retail product that is the
 * Asia/Kolkata calendar day, midnight to midnight (billingDay.ts).
 *
 * The daily limit disallows the pipeline (billing stops above it), because that
 * is what a number per day means to a SaaS that charges for throughput. A shop
 * that needs more simply upgrades; nothing is ever lost, the till refuses and
 * explains itself.
 *
 * These are product constants, not regulatory data, so a code map is the right
 * shape — the GST slabs live in the database because they are law; a price we
 * may change any day is a label in a file.
 */
export type PlanId = 'starter' | 'growth' | 'pro' | 'scale' | 'unlimited';

export interface Plan {
  readonly id: PlanId;
  readonly label: string;
  /** Maximum invoices created per day. null means no cap. */
  readonly dailyBillLimit: number | null;
  /**
   * Monthly price in paise. null until a real price is fixed — the Plan screen
   * shows a placeholder rather than a number we may regret.
   */
  readonly pricePaise: bigint | null;
}

export const PLANS: readonly Plan[] = [
  // Monthly, in paise. 0 is free and null means "not on sale — talk to us",
  // which is a different thing and must not collapse into the same value.
  // Free, and deliberately too small to run a shop on: enough to try the
  // product properly, not enough to replace a paid tier. Was 100/day, which
  // was a working free tier rather than a demo.
  { id: 'starter', label: 'Starter', dailyBillLimit: 10, pricePaise: 0n },
  { id: 'growth', label: 'Growth', dailyBillLimit: 500, pricePaise: 100_000n },
  { id: 'pro', label: 'Pro', dailyBillLimit: 1000, pricePaise: 190_000n },
  { id: 'scale', label: 'Scale', dailyBillLimit: 5000, pricePaise: 300_000n },
  { id: 'unlimited', label: 'Unlimited', dailyBillLimit: null, pricePaise: null },
];

export const PLAN_BY_ID: Readonly<Record<string, Plan>> = Object.fromEntries(
  PLANS.map((p) => [p.id, p]),
);

/** Unknown or unset plan ids fall back to the cheapest tier, never a crash. */
export function planOf(id: string | null | undefined): Plan {
  return PLAN_BY_ID[id ?? ''] ?? PLANS[0]!;
}