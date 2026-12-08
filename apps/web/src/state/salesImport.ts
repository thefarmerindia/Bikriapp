/**
 * A day's marketplace orders, turned into one bill.
 *
 * The file is read on the device and thrown away — what it said is kept, the
 * PDF itself never is. So the ONLY record that a day has already been taken in
 * is the order numbers written on the bill it made (`SavedInvoice.source`), and
 * that is what stops a second upload counting the same sale twice.
 *
 * A marketplace day is one bill per marketplace, per day, per store, with the
 * quantities of each product added up — not forty bills. Every order number is
 * still on it, so any figure can be traced back to an order.
 *
 * Nothing here writes anything on its own: `planImport` says what WOULD happen
 * and what it cannot read, the owner looks at it, and only then does
 * `commitImport` run.
 */

import { basisPoints, paise, type BillDiscount } from '@myshop/domain';
import type { ImportedOrder } from '../lib/marketplace/format';
import {
  commitSale, computeBill, costOnChannel, listItemsAt, locationOfStore, stamp, toPriced,
  type AppState, type CartEntry, type SavedInvoice, type StoredItem,
} from './store';

/** Prices are exactly what was paid: no bill discount, no rounding to the rupee. */
const NO_DISCOUNT: BillDiscount = { kind: 'PERCENT', bp: basisPoints(0) };

/** A marketplace's own code for a product, tied to the shop's item once. */
export interface SkuAlias {
  readonly marketplace: string;
  /** As printed in the file, normalised — see `normaliseSku`. */
  readonly sku: string;
  readonly itemId: string;
  readonly updatedAt?: string;
}

/**
 * Codes are typed by people into a marketplace's seller panel, and come back
 * with stray case, spaces, or a full stop on the end: `TF-GTK-017.` and
 * `tf-gtk-017` are the same product as `TF-GTK-017`.
 */
export const normaliseSku = (sku: string): string =>
  sku.trim().toLowerCase().replace(/[\s.]+$/, '').replace(/\s+/g, '');

export function aliasesOf(state: AppState): readonly SkuAlias[] {
  return state.skuAliases ?? [];
}

/** The shop's item for a marketplace code: a remembered mapping, its SKU, or its barcode. */
export function matchItem(state: AppState, marketplace: string, sku: string): StoredItem | null {
  const key = normaliseSku(sku);
  const alias = aliasesOf(state).find((a) => a.marketplace === marketplace && a.sku === key);
  if (alias !== undefined) return state.items.find((i) => i.id === alias.itemId) ?? null;
  return state.items.find((i) => normaliseSku(i.sku) === key)
    ?? state.items.find((i) => i.barcode !== '' && normaliseSku(i.barcode) === key)
    ?? null;
}

/** Remember that this marketplace's code means this item. Asked once, then never again. */
export function rememberAlias(state: AppState, marketplace: string, sku: string, itemId: string): AppState {
  const key = normaliseSku(sku);
  const others = aliasesOf(state).filter((a) => !(a.marketplace === marketplace && a.sku === key));
  return { ...state, skuAliases: [...others, { marketplace, sku: key, itemId, updatedAt: stamp() }] };
}

/** Every order number already taken in for this marketplace, from the bills themselves. */
export function importedOrderIds(state: AppState, marketplace: string): ReadonlySet<string> {
  const out = new Set<string>();
  for (const inv of state.invoices) {
    if (inv.source?.kind !== 'MARKETPLACE' || inv.source.marketplace !== marketplace) continue;
    for (const id of inv.source.orderIds) out.add(id);
  }
  return out;
}

/* ------------------------------------------------------------------ plan -- */

export interface PlannedLine {
  readonly itemId: string;
  readonly sku: string;
  readonly name: string;
  readonly qty: number;
  /** What customers paid for this product that day, in paise. */
  readonly amountPaise: string;
}

export interface PlannedDay {
  readonly day: string;
  readonly orders: number;
  readonly orderIds: readonly string[];
  readonly lines: readonly PlannedLine[];
  readonly totalPaise: string;
}

export interface UnmatchedSku {
  readonly sku: string;
  readonly description: string;
  readonly qty: number;
  readonly orders: number;
}

export interface ImportPlan {
  readonly marketplace: string;
  readonly formatId: string;
  /** Days ready to import — every line matched to an item. */
  readonly days: readonly PlannedDay[];
  /** Codes with no item yet. While any remain, the days holding them wait. */
  readonly unmatched: readonly UnmatchedSku[];
  /** Orders already on a bill from an earlier upload. Skipped, not counted twice. */
  readonly alreadyImported: number;
  /** Orders held back because a code in them is not matched yet. */
  readonly waiting: number;
}

/**
 * What an order's line was paid.
 *
 * Amazon prints an amount per line. Meesho and Flipkart print one total for the
 * order, so it is shared across that order's lines by quantity — exactly, with
 * the odd paise going to the first line rather than being lost.
 */
function amountsOf(order: ImportedOrder): bigint[] {
  const known = order.lines.map((l) => (l.amountPaise === null ? null : BigInt(l.amountPaise)));
  if (known.every((a) => a !== null)) return known as bigint[];

  const total = BigInt(order.totalPaise ?? '0');
  const units = order.lines.reduce((n, l) => n + BigInt(l.qty), 0n);
  if (units === 0n) return order.lines.map(() => 0n);
  const each = total / units;
  const out = order.lines.map((l) => each * BigInt(l.qty));
  out[0] = (out[0] ?? 0n) + (total - out.reduce((n, a) => n + a, 0n));
  return out;
}

/** What importing these orders would do. Writes nothing. */
export function planImport(
  state: AppState, orders: readonly ImportedOrder[], marketplace: string, formatId: string,
): ImportPlan {
  const seen = importedOrderIds(state, marketplace);
  const fresh = orders.filter((o) => !seen.has(o.orderId));

  const unmatched = new Map<string, { sku: string; description: string; qty: number; orders: number }>();
  const byDay = new Map<string, { orderIds: string[]; lines: Map<string, PlannedLine>; total: bigint }>();
  let waiting = 0;

  for (const order of fresh) {
    const amounts = amountsOf(order);
    const matched = order.lines.map((line) => ({ line, item: matchItem(state, marketplace, line.sku) }));
    const missing = matched.filter((m) => m.item === null);

    if (missing.length > 0) {
      waiting += 1;
      for (const { line } of missing) {
        const key = normaliseSku(line.sku);
        const prev = unmatched.get(key);
        unmatched.set(key, {
          sku: line.sku.trim(),
          description: prev?.description !== undefined && prev.description !== '' ? prev.description : line.description,
          qty: (prev?.qty ?? 0) + line.qty,
          orders: (prev?.orders ?? 0) + 1,
        });
      }
      continue;
    }

    const day = byDay.get(order.day) ?? { orderIds: [], lines: new Map<string, PlannedLine>(), total: 0n };
    day.orderIds.push(order.orderId);
    matched.forEach(({ line, item }, i) => {
      const amount = amounts[i] ?? 0n;
      const prev = day.lines.get(item!.id);
      day.lines.set(item!.id, {
        itemId: item!.id,
        sku: item!.sku,
        name: item!.name,
        qty: (prev?.qty ?? 0) + line.qty,
        amountPaise: ((prev === undefined ? 0n : BigInt(prev.amountPaise)) + amount).toString(),
      });
      day.total += amount;
    });
    byDay.set(order.day, day);
  }

  return {
    marketplace,
    formatId,
    days: [...byDay.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([day, d]) => ({
        day, orders: d.orderIds.length, orderIds: d.orderIds,
        lines: [...d.lines.values()], totalPaise: d.total.toString(),
      })),
    unmatched: [...unmatched.values()].sort((a, b) => b.qty - a.qty),
    alreadyImported: orders.length - fresh.length,
    waiting,
  };
}

/* ---------------------------------------------------------------- commit -- */

/** Noon in shop time: a bill for a past day belongs to that day, not to now. */
const noonOn = (day: string): string => new Date(`${day}T12:00:00+05:30`).toISOString();

/**
 * One line's worth of cart entries, priced at what the customer actually paid.
 *
 * A total that does not divide evenly by the quantity is split rather than
 * rounded — three of something for ₹100 becomes two at ₹33.33 and one at
 * ₹33.34 — so the bill adds up to the marketplace's figure to the paisa.
 */
function entriesFor(state: AppState, marketplace: string, item: StoredItem, line: PlannedLine): CartEntry[] {
  /*
   * Costed at what the product costs ON THAT MARKETPLACE.
   *
   * Every platform takes a different cut and ships differently, so one shop
   * cost across all of them produces a profit figure that is wrong on every
   * platform at once. Where no platform cost is set, the shop's own is used —
   * correct for anything that costs the same everywhere.
   */
  const priced = { ...toPriced(item), cost: costOnChannel(state, item, marketplace) };
  const amount = BigInt(line.amountPaise);
  const qty = BigInt(line.qty);
  const each = amount / qty;
  const odd = Number(amount - each * qty);
  const entry = (n: number, unit: bigint, tag: string): CartEntry =>
    ({ lineId: `${line.itemId}-${tag}`, item: { ...priced, retail: paise(unit) }, qty: n });

  if (odd === 0) return [entry(line.qty, each, 'a')];
  return [
    ...(line.qty - odd > 0 ? [entry(line.qty - odd, each, 'a')] : []),
    entry(odd, each + 1n, 'b'),
  ];
}

export interface Committed {
  readonly state: AppState;
  readonly invoices: readonly SavedInvoice[];
}

/**
 * Make the bills. One per day in the plan, dated that day, paid by the
 * marketplace — which is money in the bank, not in the drawer — with the stock
 * coming down from this store's pool exactly as a counter sale does.
 */
export function commitImport(
  state: AppState,
  plan: ImportPlan,
  who: { readonly staffId: string; readonly staffName: string; readonly deviceId?: string },
): Committed {
  let next = state;
  const invoices: SavedInvoice[] = [];
  const importedAt = stamp();

  for (const day of plan.days) {
    const entries: CartEntry[] = [];
    for (const line of day.lines) {
      const item = next.items.find((i) => i.id === line.itemId);
      if (item === undefined) continue;   // deleted between planning and pressing the button
      entries.push(...entriesFor(next, plan.marketplace, item, line));
    }
    if (entries.length === 0) continue;

    // Marketplace products are listed on this store's own list, the same as a
    // purchase does — an imported sale must not leave a product unlisted.
    next = listItemsAt(next, day.lines.map((l) => l.itemId), locationOfStore(next, next.currentStoreId));

    const bill = computeBill(entries, 'INCLUSIVE', NO_DISCOUNT, false, false);
    const out = commitSale(next, {
      bill,
      mode: 'INCLUSIVE',
      partyId: null,
      tenders: [{ method: 'MARKETPLACE', amount: bill.totals.total }],
      staffId: who.staffId,
      staffName: who.staffName,
      at: noonOn(day.day),
      source: {
        kind: 'MARKETPLACE', marketplace: plan.marketplace, formatId: plan.formatId,
        orderIds: day.orderIds, importedAt,
      },
      ...(who.deviceId !== undefined ? { deviceId: who.deviceId } : {}),
    });
    next = out.state;
    invoices.push(out.invoice);
  }

  return { state: next, invoices };
}
