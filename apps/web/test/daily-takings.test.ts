import { basisPoints, type BillDiscount } from '@myshop/domain';
import { describe, expect, it } from 'vitest';
import { dailyTakings } from '../src/lib/dailyTakings';
import { commitSale, computeBill, newOrgState, toPriced, upsertItem, upsertLocation, upsertStore, type AppState, type StoredItem } from '../src/state/store';

const NONE: BillDiscount = { kind: 'PERCENT', bp: basisPoints(0) };
const item: StoredItem = {
  id: 'atta', sku: 'ATTA', unit: 'PCS', barcode: '', name: 'Atta', hsn: '', category: 'Grocery', rateBp: 500,
  costPaise: '1000', retailPaise: '10000', wholesalePaise: null, wholesaleMinQty: null, askAtBilling: false, active: true, imageKey: null,
};

function sale(s: AppState, storeId: string, at: string, qty: number): AppState {
  const b = computeBill([{ lineId: 'l', item: toPriced(s.items[0]!), qty }], 'INCLUSIVE', NONE, false, true);
  const out = commitSale({ ...s, currentStoreId: storeId }, { bill: b, mode: 'INCLUSIVE', partyId: null, tenders: [{ method: 'CASH', amount: b.totals.total }], staffId: 'u', staffName: 'U' });
  return { ...out.state, invoices: out.state.invoices.map((i) => (i.id === out.invoice.id ? { ...i, eventTime: at } : i)) };
}

function twoStores(): AppState {
  let s = upsertItem(newOrgState('Shop'), item, 100, 'loc1');
  s = upsertLocation(s, { id: 'loc2', name: 'Two', active: true });
  return upsertStore(s, { id: 'st2', name: 'Two', line2: '', stockLocationId: 'loc2', gstin: '', prefix: 'TWO', deviceCode: '1', active: true });
}

const NOW = new Date('2026-09-14T08:00:00.000Z');
const total = (rows: ReturnType<typeof dailyTakings>) => rows.reduce((n, r) => n + r.total, 0n);

describe('the P&L daily takings chart', () => {
  it('adds up only the open store’s bills', () => {
    let s = sale(twoStores(), 'st1', '2026-09-13T06:00:00.000Z', 2);
    s = sale(s, 'st2', '2026-09-13T06:00:00.000Z', 5);
    expect(total(dailyTakings(s, 'st1', 14, NOW))).toBe(20000n);
    expect(total(dailyTakings(s, 'st2', 14, NOW))).toBe(50000n);
  });

  it('puts a bill from 12:30am in India on that day, not the UTC day before', () => {
    // 19:00 UTC on 12 Sept is 00:30 on 13 Sept in India.
    const s = sale(twoStores(), 'st1', '2026-09-12T19:00:00.000Z', 1);
    const rows = dailyTakings(s, 'st1', 14, NOW);
    expect(rows.find((r) => r.day === '2026-09-13')!.total).toBe(10000n);
    expect(rows.find((r) => r.day === '2026-09-12')!.total).toBe(0n);
  });

  it('covers the last 14 shop days, ending today', () => {
    const rows = dailyTakings(twoStores(), 'st1', 14, NOW);
    expect(rows).toHaveLength(14);
    expect(rows[13]!.day).toBe('2026-09-14');
  });

  it('separates the till from the shop: takings carry tax, revenue does not', () => {
    // Two at ₹100 inclusive of 5%: ₹200 through the till, ₹190.48 earned,
    // ₹20 of stock gone. The chart draws the profit inside the revenue, so the
    // two must never be the same number.
    const s = sale(twoStores(), 'st1', '2026-09-13T06:00:00.000Z', 2);
    const day = dailyTakings(s, 'st1', 14, NOW).find((r) => r.day === '2026-09-13')!;
    expect(day.total).toBe(20000n);
    expect(day.revenue).toBe(19048n);
    expect(day.cost).toBe(2000n);
    expect(day.profit).toBe(day.revenue - day.cost);
    // The orange can never be taller than the bar it sits in.
    expect(day.profit).toBeLessThan(day.revenue);
  });

  it('leaves a day with no bills at nothing, not at a guess', () => {
    const rows = dailyTakings(twoStores(), 'st1', 14, NOW);
    expect(rows.every((r) => r.revenue === 0n && r.cost === 0n && r.profit === 0n)).toBe(true);
  });
});
