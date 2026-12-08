import { billingDayOf } from '@myshop/domain';
import { activeInvoices, type AppState } from '../state/store';

export interface DayTakings {
  readonly day: string;
  /** Everything that went through the till, tax included. */
  readonly total: bigint;
  /** What the shop earned: the same bills excluding tax. */
  readonly revenue: bigint;
  /** What those bills cost the shop to buy. */
  readonly cost: bigint;
  /** Revenue less cost of goods. Before the shop's own expenses. */
  readonly profit: bigint;
}

/**
 * What one store took on each of the last `days` days, oldest first.
 *
 * The P&L chart used to add up every store's bills — the only figure on that
 * screen that did — and grouped them by UTC date, so a bill rung up after
 * midnight in India fell on the day before. Days here are shop days
 * (Asia/Kolkata), the same days the Sales range and the plan's daily limit use.
 *
 * Three figures a day rather than one, because the chart draws the profit
 * inside the revenue. Tax is not the shop's money and is kept out of both:
 * `total` is what the till saw, `revenue` is what the shop earned.
 */
export function dailyTakings(
  state: AppState, storeId: string, days = 14, now: Date = new Date(),
): DayTakings[] {
  const map = new Map<string, { total: bigint; revenue: bigint; cost: bigint }>();
  for (let i = days - 1; i >= 0; i -= 1) {
    map.set(
      billingDayOf(new Date(now.getTime() - i * 86_400_000).toISOString()),
      { total: 0n, revenue: 0n, cost: 0n },
    );
  }
  for (const inv of activeInvoices(state)) {
    if (inv.storeId !== storeId) continue;
    const cur = map.get(billingDayOf(inv.eventTime));
    if (cur === undefined) continue;
    map.set(billingDayOf(inv.eventTime), {
      total: cur.total + BigInt(inv.totalPaise),
      revenue: cur.revenue + BigInt(inv.taxablePaise),
      cost: cur.cost + inv.lines.reduce((m, l) => m + BigInt(l.costPaise), 0n),
    });
  }
  return [...map.entries()].map(([day, v]) => ({
    day, total: v.total, revenue: v.revenue, cost: v.cost, profit: v.revenue - v.cost,
  }));
}
