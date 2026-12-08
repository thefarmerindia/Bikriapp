/**
 * Taking a bill off the books.
 *
 * What a shopkeeper means by "delete this bill" is that it should stop
 * counting. What this software must never do is let a sale disappear without
 * trace, because the one thing an owner will eventually need from it is proof
 * of what happened. So: it leaves every total, and it leaves nothing else.
 *
 * These tests hold both halves. Every report is checked through the same
 * function the screens read — a withdrawal that dropped out of the P&L but
 * stayed in the day's takings would be worse than one that did nothing.
 */
import { basisPoints, type BillDiscount } from '@myshop/domain';
import { describe, expect, it } from 'vitest';
import { dailyTakings } from '../src/lib/dailyTakings';
import {
  activeInvoices, balanceOf, cancellationOf, commitEdit, commitSale, computeBill, isWithdrawal,
  newOrgState, stockOf, toPriced, upsertItem, whyWithdrawBlocked, withdrawInvoice,
  type AppState, type StoredItem,
} from '../src/state/store';

const NONE: BillDiscount = { kind: 'PERCENT', bp: basisPoints(0) };
const item = (id: string, retail: number): StoredItem => ({
  id, sku: id.toUpperCase(), unit: 'PCS', barcode: '', name: `Item ${id}`, hsn: '1101',
  category: 'Grocery', rateBp: 500, costPaise: String(retail * 60), retailPaise: String(retail * 100),
  wholesalePaise: null, wholesaleMinQty: null, askAtBilling: false, active: true, imageKey: null,
});

function shop(): AppState {
  let s = newOrgState('Test');
  s = upsertItem(s, item('atta', 300), 50, s.stockLocations[0]!.id);
  return { ...s, parties: [{ id: 'p-1', name: 'Ram', phone: '', isWholesale: false, address: '', note: '' }] };
}
const loc = (s: AppState) => s.stockLocations[0]!.id;

function sell(s: AppState, qty: number, credit = false) {
  const entries = [{ lineId: 'l', item: toPriced(s.items[0]!), qty }];
  const bill = computeBill(entries, 'INCLUSIVE', NONE, false, true);
  return commitSale(s, {
    bill, mode: 'INCLUSIVE', partyId: credit ? 'p-1' : null,
    tenders: [{ method: credit ? 'CREDIT' : 'CASH', amount: bill.totals.total }],
    staffId: 'u-1', staffName: 'Ramesh',
  });
}

const take = (s: AppState, id: string, reason = 'Billed twice') =>
  withdrawInvoice(s, { invoiceId: id, reason, staffId: 'u-2', staffName: 'Owner' });

describe('a bill taken off the books', () => {
  it('stops counting everywhere the screens read', () => {
    const sold = sell(shop(), 2);
    const out = take(sold.state, sold.invoice.id);

    expect(activeInvoices(out.state)).toHaveLength(0);
    // The P&L, the dashboard and the daily takings chart all read this.
    const day = dailyTakings(out.state, out.state.currentStoreId, 14).at(-1)!;
    expect(day.revenue).toBe(0n);
    expect(day.total).toBe(0n);
    expect(day.profit).toBe(0n);
  });

  it('keeps the bill, its number and who took it off', () => {
    const sold = sell(shop(), 2);
    const out = take(sold.state, sold.invoice.id, 'Customer returned everything');

    // Nothing is deleted. The row is exactly as it was issued.
    const kept = out.state.invoices.find((i) => i.id === sold.invoice.id);
    expect(kept).toEqual(sold.invoice);

    const c = cancellationOf(out.state, sold.invoice.id)!;
    expect(isWithdrawal(c)).toBe(true);
    expect(c.invoiceNo).toBe(sold.invoice.invoiceNo);
    expect(c.staffName).toBe('Owner');
    expect(c.reason).toBe('Customer returned everything');
    // Nothing replaced it, and saying otherwise would invent a bill.
    expect(c.replacedByNo).toBeUndefined();
    expect(c.replacedById).toBeUndefined();
  });

  it('puts the stock back on the shelf', () => {
    const s = shop();
    const sold = sell(s, 3);
    expect(stockOf(sold.state, loc(sold.state), 'atta')).toBe(47);

    const out = take(sold.state, sold.invoice.id);
    expect(stockOf(out.state, loc(out.state), 'atta')).toBe(50);
  });

  it('takes the udhaar back off the khata', () => {
    const sold = sell(shop(), 2, true);
    expect(balanceOf(sold.state, 'p-1')).not.toBe(0n);

    const out = take(sold.state, sold.invoice.id);
    expect(balanceOf(out.state, 'p-1')).toBe(0n);
  });

  it('leaves a cash sale’s khata alone', () => {
    const sold = sell(shop(), 2);
    const out = take(sold.state, sold.invoice.id);
    expect(out.state.khata ?? []).toHaveLength((sold.state.khata ?? []).length);
  });

  it('never gives the number to another sale', () => {
    const sold = sell(shop(), 1);
    const out = take(sold.state, sold.invoice.id);
    const next = sell(out.state, 1);
    expect(next.invoice.invoiceNo).not.toBe(sold.invoice.invoiceNo);
  });

  it('refuses a bill that is already off the books', () => {
    const sold = sell(shop(), 1);
    const out = take(sold.state, sold.invoice.id);
    expect(whyWithdrawBlocked(out.state, sold.invoice.id)).toContain('already out of the books');
    expect(() => take(out.state, sold.invoice.id)).toThrow(/already out of the books/);
  });

  it('refuses a bill that was corrected, and says what replaced it', () => {
    const sold = sell(shop(), 2);
    const entries = [{ lineId: 'e', item: toPriced(sold.state.items[0]!), qty: 3 }];
    const bill = computeBill(entries, 'INCLUSIVE', NONE, false, true);
    const fixed = commitEdit(sold.state, {
      originalId: sold.invoice.id, reason: 'wrong quantity', bill, mode: 'INCLUSIVE', partyId: null,
      tenders: [{ method: 'CASH', amount: bill.totals.total }], staffId: 'u-2', staffName: 'Owner',
    });
    const why = whyWithdrawBlocked(fixed.state, sold.invoice.id);
    expect(why).toContain(fixed.invoice.invoiceNo);
  });

  it('refuses a bill nobody has', () => {
    expect(whyWithdrawBlocked(shop(), 'nope')).toBe('That bill could not be found.');
  });

  it('does not move the till to the withdrawn bill’s store', () => {
    const sold = sell(shop(), 1);
    const elsewhere: AppState = { ...sold.state, currentStoreId: 'st-other' };
    const out = take(elsewhere, sold.invoice.id);
    expect(out.state.currentStoreId).toBe('st-other');
  });

  it('can be withdrawn after a correction, on the bill that replaced it', () => {
    // The correction is a bill like any other; if it was wrong too, it goes.
    const sold = sell(shop(), 2);
    const entries = [{ lineId: 'e', item: toPriced(sold.state.items[0]!), qty: 3 }];
    const bill = computeBill(entries, 'INCLUSIVE', NONE, false, true);
    const fixed = commitEdit(sold.state, {
      originalId: sold.invoice.id, reason: 'wrong quantity', bill, mode: 'INCLUSIVE', partyId: null,
      tenders: [{ method: 'CASH', amount: bill.totals.total }], staffId: 'u-2', staffName: 'Owner',
    });
    const out = take(fixed.state, fixed.invoice.id, 'Not our sale at all');
    expect(activeInvoices(out.state)).toHaveLength(0);
    expect(stockOf(out.state, loc(out.state), 'atta')).toBe(50);
  });
});
