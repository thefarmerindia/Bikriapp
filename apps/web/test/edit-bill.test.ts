import { balanceDrift, replayBalances } from '../src/state/balances';
import { basisPoints, paise, type BillDiscount } from '@myshop/domain';
import { describe, expect, it } from 'vitest';
import {
  activeInvoices, balanceOf, cancellationOf, commitEdit, commitSale, computeBill, editSeed,
  newOrgState, stockOf, toPriced, upsertItem, type AppState, type StoredItem,
} from '../src/state/store';

const NO_DISCOUNT: BillDiscount = { kind: 'PERCENT', bp: basisPoints(0) };
const item = (id: string, retail: number, over: Partial<StoredItem> = {}): StoredItem => ({
  id, sku: id.toUpperCase(), unit: 'PCS', barcode: '', name: `Item ${id}`, hsn: '1101',
  category: 'Grocery', rateBp: 500, costPaise: String(retail * 60), retailPaise: String(retail * 100),
  wholesalePaise: null, wholesaleMinQty: null, askAtBilling: false, active: true, imageKey: null, ...over,
});

function shop(): AppState {
  let s = newOrgState('Test');
  s = upsertItem(s, item('atta', 300), 50, s.stockLocations[0]!.id);
  s = upsertItem(s, item('salt', 28), 50, s.stockLocations[0]!.id);
  return { ...s, parties: [{ id: 'p-1', name: 'Ram', phone: '', isWholesale: false, address: '', note: '' }] };
}
const loc = (s: AppState) => s.stockLocations[0]!.id;

function sell(s: AppState, qtys: Record<string, number>, credit = false) {
  const entries = Object.entries(qtys).map(([id, qty], n) => ({
    lineId: `l${n}`, item: toPriced(s.items.find((i) => i.id === id)!), qty,
  }));
  const bill = computeBill(entries, 'INCLUSIVE', NO_DISCOUNT, false, true);
  return commitSale(s, {
    bill, mode: 'INCLUSIVE', partyId: credit ? 'p-1' : null,
    tenders: [{ method: credit ? 'CREDIT' : 'CASH', amount: bill.totals.total }],
    staffId: 'u-1', staffName: 'Ramesh',
  });
}

function edit(s: AppState, originalId: string, qtys: Record<string, number>, credit = false) {
  const entries = Object.entries(qtys).map(([id, qty], n) => ({
    lineId: `e${n}`, item: toPriced(s.items.find((i) => i.id === id)!), qty,
  }));
  const bill = computeBill(entries, 'INCLUSIVE', NO_DISCOUNT, false, true);
  return commitEdit(s, {
    originalId, reason: 'wrong quantity', bill, mode: 'INCLUSIVE', partyId: credit ? 'p-1' : null,
    tenders: [{ method: credit ? 'CREDIT' : 'CASH', amount: bill.totals.total }],
    staffId: 'u-2', staffName: 'Owner',
  });
}

describe('the corrected bill is the same sale', () => {
  /** A sale rung up three days ago, corrected today. */
  const daysAgo = (s: AppState, id: string, iso: string): AppState => ({
    ...s,
    invoices: s.invoices.map((i) => (i.id === id ? { ...i, eventTime: iso } : i)),
  });

  it('keeps the day the sale actually happened', () => {
    // Otherwise a Tuesday's takings move to Thursday because somebody fixed a
    // quantity, and the customer is handed a bill dated after the goods left.
    const sold = sell(shop(), { atta: 2 });
    const back = daysAgo(sold.state, sold.invoice.id, '2026-09-26T05:30:00.000Z');
    const fixed = edit(back, sold.invoice.id, { atta: 3 });
    expect(fixed.invoice.eventTime).toBe('2026-09-26T05:30:00.000Z');
  });

  it('keeps the person who rang it up, not the person correcting it', () => {
    // Which is also whose signature goes on the paper.
    const sold = sell(shop(), { atta: 2 });
    const fixed = edit(sold.state, sold.invoice.id, { atta: 3 });
    expect(fixed.invoice.staffId).toBe('u-1');
    expect(fixed.invoice.staffName).toBe('Ramesh');
  });

  it('records who made the correction, and when, on the cancellation', () => {
    // The trail is not lost by the two above — it moves to where it belongs.
    const sold = sell(shop(), { atta: 2 });
    const back = daysAgo(sold.state, sold.invoice.id, '2026-09-26T05:30:00.000Z');
    const fixed = edit(back, sold.invoice.id, { atta: 3 });
    expect(fixed.cancellation.staffId).toBe('u-2');
    expect(fixed.cancellation.staffName).toBe('Owner');
    expect(fixed.cancellation.reason).toBe('wrong quantity');
    expect(fixed.cancellation.at > '2026-09-26T05:30:00.000Z').toBe(true);
  });

  it('still takes a number of its own', () => {
    // Rule 46(b): a bill's number is its own and is never reused.
    const sold = sell(shop(), { atta: 2 });
    const fixed = edit(sold.state, sold.invoice.id, { atta: 3 });
    expect(fixed.invoice.invoiceNo).not.toBe(sold.invoice.invoiceNo);
    expect(fixed.invoice.replaces).toEqual({ id: sold.invoice.id, invoiceNo: sold.invoice.invoiceNo });
  });
});

describe('editing a bill', () => {
  it('leaves the original bill exactly as it was handed to the customer', () => {
    const sold = sell(shop(), { atta: 2 });
    const before = JSON.stringify(sold.invoice);
    const edited = edit(sold.state, sold.invoice.id, { atta: 1 });
    const original = edited.state.invoices.find((i) => i.id === sold.invoice.id)!;
    expect(JSON.stringify(original)).toBe(before);
  });

  it('keeps both bills in the books and links them both ways', () => {
    const sold = sell(shop(), { atta: 2 });
    const edited = edit(sold.state, sold.invoice.id, { atta: 1 });
    expect(edited.state.invoices).toHaveLength(2);
    expect(edited.invoice.replaces).toEqual({ id: sold.invoice.id, invoiceNo: sold.invoice.invoiceNo });
    const c = cancellationOf(edited.state, sold.invoice.id)!;
    expect(c.replacedByNo).toBe(edited.invoice.invoiceNo);
    expect(c.reason).toBe('wrong quantity');
  });

  it('counts only the replacement in every total', () => {
    const sold = sell(shop(), { atta: 2 });
    const edited = edit(sold.state, sold.invoice.id, { atta: 1 });
    expect(activeInvoices(edited.state).map((i) => i.id)).toEqual([edited.invoice.id]);
  });

  it('puts stock back exactly, then takes only what the corrected bill sold', () => {
    const s = shop();
    const sold = sell(s, { atta: 3, salt: 2 });
    expect(stockOf(sold.state, loc(s), 'atta')).toBe(47);
    const edited = edit(sold.state, sold.invoice.id, { atta: 1 });
    expect(stockOf(edited.state, loc(s), 'atta')).toBe(49);
    // Salt was dropped from the corrected bill, so all of it comes back.
    expect(stockOf(edited.state, loc(s), 'salt')).toBe(50);
  });

  it('takes the udhar off the khata and puts the corrected amount on', () => {
    const sold = sell(shop(), { atta: 2 }, true);
    const owedBefore = balanceOf(sold.state, 'p-1');
    expect(owedBefore).toBe(BigInt(sold.invoice.totalPaise));
    const edited = edit(sold.state, sold.invoice.id, { atta: 1 }, true);
    expect(balanceOf(edited.state, 'p-1')).toBe(BigInt(edited.invoice.totalPaise));
  });

  it('can move a credit bill to cash, clearing the udhar entirely', () => {
    const sold = sell(shop(), { atta: 2 }, true);
    const edited = edit(sold.state, sold.invoice.id, { atta: 2 }, false);
    expect(balanceOf(edited.state, 'p-1')).toBe(0n);
  });

  it('never deletes a ledger row — corrections only add', () => {
    const sold = sell(shop(), { atta: 2 }, true);
    const edited = edit(sold.state, sold.invoice.id, { atta: 1 }, true);
    for (const m of sold.state.stock) expect(edited.state.stock).toContainEqual(m);
    for (const k of sold.state.khata) expect(edited.state.khata).toContainEqual(k);
  });

  it('keeps the stored balances equal to a replay of the ledgers', () => {
    const sold = sell(shop(), { atta: 3, salt: 2 }, true);
    const edited = edit(sold.state, sold.invoice.id, { atta: 1 }, false);
    expect(balanceDrift(edited.state.balances, replayBalances(edited.state))).toEqual([]);
  });

  it('gives the replacement the next number in the series', () => {
    const sold = sell(shop(), { atta: 2 });
    const edited = edit(sold.state, sold.invoice.id, { atta: 1 });
    expect(edited.invoice.seq).toBe(sold.invoice.seq + 1);
    expect(edited.invoice.invoiceNo).not.toBe(sold.invoice.invoiceNo);
  });

  it('refuses to replace a bill that was already replaced', () => {
    const sold = sell(shop(), { atta: 2 });
    const edited = edit(sold.state, sold.invoice.id, { atta: 1 });
    expect(() => edit(edited.state, sold.invoice.id, { atta: 3 })).toThrow(/already replaced/);
  });

  it('issues the replacement at the original store without moving this till', () => {
    const s0 = shop();
    const s = { ...s0, stores: [...s0.stores, { ...s0.stores[0]!, id: 'st2', deviceCode: '2' }] };
    const sold = sell(s, { atta: 1 });
    const elsewhere = { ...sold.state, currentStoreId: 'st2' };
    const edited = edit(elsewhere, sold.invoice.id, { atta: 2 });
    expect(edited.invoice.storeId).toBe(sold.invoice.storeId);
    expect(edited.state.currentStoreId).toBe('st2');
  });
});

describe('loading a bill back into the cart', () => {
  it('uses the price it was billed at, not today’s price', () => {
    const sold = sell(shop(), { atta: 2 });
    const repriced = { ...sold.state, items: sold.state.items.map((i) => (i.id === 'atta' ? { ...i, retailPaise: '99900' } : i)) };
    const seed = editSeed(repriced, sold.invoice);
    const bill = computeBill(seed.entries, seed.mode, seed.discount, false, seed.roundOff);
    expect(bill.totals.total.toString()).toBe(sold.invoice.totalPaise);
  });

  it('restores the customer, tax basis and quantities', () => {
    const sold = sell(shop(), { atta: 2, salt: 3 }, true);
    const seed = editSeed(sold.state, sold.invoice);
    expect(seed.partyId).toBe('p-1');
    expect(seed.mode).toBe('INCLUSIVE');
    expect(seed.entries.map((e) => [e.item.id, e.qty])).toEqual([['atta', 2], ['salt', 3]]);
  });

  it('still works when an item on the bill has since been deleted', () => {
    const sold = sell(shop(), { atta: 2 });
    const gone = { ...sold.state, items: [] };
    const seed = editSeed(gone, sold.invoice);
    expect(seed.entries[0]!.item.name).toBe('Item atta');
  });
});
