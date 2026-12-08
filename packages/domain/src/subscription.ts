/**
 * Subscription: whether a shop may keep billing, and until when.
 *
 * A plan (plans.ts) says how MUCH a shop may bill. This says whether it may
 * bill at all. They are deliberately separate: the allowance is a product
 * constant, the subscription is a clock.
 *
 * THE STORED STATUS IS NEVER THE ANSWER. A row saying "active" with a period
 * that ended in March is not active; it is a row nobody has looked at since
 * March. Status is derived here, from the period end against the current
 * instant, so nothing has to run at midnight for a lapse to take effect and
 * there is no cron whose failure silently gives the product away. The stored
 * column exists only to record decisions a clock cannot make — a cancellation,
 * or a payment that failed.
 *
 * Everything is evaluated SERVER-side. A client that decides its own expiry has
 * no expiry, the same reason permissions are re-read from the database on every
 * request rather than trusted from a token.
 */

import { billingDayOf, todayBillingDay } from './billingDay.js';
import { planOf, type Plan, type PlanId } from './plans.js';

/**
 * What the shop's record says. Distinct from what is TRUE right now, which is
 * `effectiveStatus`.
 *
 * - `active` — paid, or on a plan that costs nothing.
 * - `past_due` — the period ended and the grace window has not. Full service:
 *   a shop mid-trade must not stop because a payment is two days late.
 * - `lapsed` — grace is over. Read-only; see `mayAddBills`.
 * - `cancelled` — the owner asked to stop. Serves out the paid period, then
 *   lapses like any other. Never an immediate cut-off, because they have
 *   already paid for the days remaining.
 */
export type SubscriptionStatus = 'active' | 'past_due' | 'lapsed' | 'cancelled';

/**
 * How long after a period ends before billing stops.
 *
 * Seven days, because these are cash businesses and a renewal can wait for the
 * owner to come back from a wedding. The cost of being wrong in this direction
 * is a week of free service; in the other, it is a shop that cannot bill on a
 * Saturday morning.
 */
export const GRACE_DAYS = 7;

export interface Subscription {
  readonly planId: PlanId | string;
  /** What the record says. Only `cancelled` overrides the clock. */
  readonly status: SubscriptionStatus;
  /**
   * ISO instant the paid period ends, or null for a plan that never expires.
   *
   * Null is the free tier, and it means "no subscription is needed here" — not
   * "expired long ago". Those must never collapse into the same value.
   */
  readonly currentPeriodEnd: string | null;
}

/** A free plan needs no subscription; anything with a price does. */
export function isPaidPlan(plan: Plan): boolean {
  return plan.pricePaise === null || plan.pricePaise > 0n;
}

/** `YYYY-MM-DD`, n days after a billing day. Calendar arithmetic, in Kolkata. */
function addDays(day: string, days: number): string {
  const [y = 0, m = 1, d = 1] = day.split('-').map(Number);
  const at = new Date(Date.UTC(y, m - 1, d + days));
  return at.toISOString().slice(0, 10);
}

/**
 * What is true right now.
 *
 * Days are Asia/Kolkata days, the same definition the daily allowance counts
 * by, so "your subscription ended on the 3rd" and "you used your 3rd of
 * October allowance" mean the same 3rd of October.
 */
export function effectiveStatus(sub: Subscription, now: Date = new Date()): SubscriptionStatus {
  const plan = planOf(sub.planId);

  // A plan that costs nothing cannot lapse. There is no period to end.
  if (!isPaidPlan(plan)) return 'active';

  // A paid plan with no period was never actually paid for. Treat it as lapsed
  // rather than as free: the alternative is that setting a tier without paying
  // grants it forever, which is the hole this whole file exists to close.
  if (sub.currentPeriodEnd === null) return 'lapsed';

  const today = billingDayOf(now.toISOString());
  const endsOn = billingDayOf(sub.currentPeriodEnd);

  // Inclusive of the last day: a period ending today is still running today.
  if (today <= endsOn) return sub.status === 'cancelled' ? 'cancelled' : 'active';
  if (today <= addDays(endsOn, GRACE_DAYS)) return 'past_due';
  return 'lapsed';
}

/**
 * May this shop put NEW bills into its books?
 *
 * The one question the write path asks. `past_due` is deliberately yes — the
 * grace window is the whole point of having one.
 */
export function mayAddBills(sub: Subscription, now: Date = new Date()): boolean {
  return effectiveStatus(sub, now) !== 'lapsed';
}

/**
 * What a lapsed shop can still do, stated once so the API and the UI cannot
 * drift apart about it.
 *
 * READ AND EXPORT ARE NEVER WITHDRAWN. Under CGST s.36 a registered person must
 * retain books for years after the fact (docs/ASSUMPTIONS.md A-015), and a
 * shopkeeper cannot discharge that duty against records they are locked out of.
 * Withholding a shop's own history over an unpaid ₹1,000 would also simply be
 * wrong. Everything except adding new bills continues to work — including
 * recording that a customer settled their khata, which is money coming IN and
 * the last thing to take away from someone who is behind on a payment.
 */
export function lapsedCapabilities(): {
  readonly signIn: true;
  readonly readEverything: true;
  readonly export: true;
  readonly recordKhataPayment: true;
  readonly addBills: false;
} {
  return {
    signIn: true, readEverything: true, export: true,
    recordKhataPayment: true, addBills: false,
  };
}

/** Days until the paid period ends. Negative once it has. Null if it never does. */
export function daysRemaining(sub: Subscription, now: Date = new Date()): number | null {
  if (sub.currentPeriodEnd === null) return null;
  const a = Date.parse(`${billingDayOf(now.toISOString())}T00:00:00Z`);
  const b = Date.parse(`${billingDayOf(sub.currentPeriodEnd)}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

/**
 * Extend a subscription by one month from wherever it currently stands.
 *
 * From the existing end when that is still in the future, so paying early never
 * costs a shop the days it already has; from today when it is in the past, so a
 * shop returning after three months away pays for the month ahead rather than
 * buying back months it did not use.
 */
export function renewedPeriodEnd(sub: Subscription, now: Date = new Date()): string {
  const today = todayBillingDay();
  const from = sub.currentPeriodEnd !== null && billingDayOf(sub.currentPeriodEnd) > today
    ? billingDayOf(sub.currentPeriodEnd)
    : billingDayOf(now.toISOString());

  const [y = 0, m = 1, d = 1] = from.split('-').map(Number);
  // Day 0 of the month after next is the last day of next month, so a 31st
  // renewing into a 30-day month lands on the 30th rather than sliding into
  // the month after.
  const lastOfNext = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d, lastOfNext))).toISOString().slice(0, 10);
}
