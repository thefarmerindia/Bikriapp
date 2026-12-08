import { basisPoints, type BillDiscount } from '@myshop/domain';
import { describe, expect, it } from 'vitest';
import { mergeStates } from '../src/state/merge';
import {
  commitEdit, commitSale, computeBill, deviceSeries, newOrgState, nextInvoiceNumber,
  registerDevice, toPriced, upsertItem, upsertStore, type AppState, type StoredItem,
} from '../src/state/store';

const NONE: BillDiscount = { kind: 'PERCENT', bp: basisPoints(0) };
const AT = '2026-09-13T09:00:00.000Z';
const item: StoredItem = {
  id: 'a', sku: 'A', unit: 'PCS', barcode: '', name: 'Atta', hsn: '', category: 'Grocery', rateBp: 500,
  costPaise: '1000', retailPaise: '2000', wholesalePaise: null, wholesaleMinQty: null,
  askAtBilling: false, active: true, imageKey: null,
};

function shop(): AppState {
  const s = newOrgState('Test');
  return upsertItem(s, item, 50, s.stockLocations[0]!.id);
}

function register(s: AppState, deviceId: string, storeId = s.currentStoreId, at = AT): AppState {
  const r = registerDevice(s, { deviceId, storeId, label: deviceId, at });
  if ('error' in r) throw new Error(r.error);
  return r.state;
}

function sale(s: AppState, deviceId?: string) {
  const bill = computeBill([{ lineId: 'l', item: toPriced(s.items[0]!), qty: 1 }], 'INCLUSIVE', NONE, false, true);
  return commitSale(s, {
    bill, mode: 'INCLUSIVE', partyId: null, tenders: [{ method: 'CASH', amount: bill.totals.total }],
    staffId: 'u', staffName: 'U', ...(deviceId !== undefined ? { deviceId } : {}),
  });
}

describe('registering a device', () => {
  it('gives the first device A and the second B', () => {
    let s = register(shop(), 'counter');
    s = register(s, 'phone');
    expect(deviceSeries(s, 'counter', s.currentStoreId)?.letter).toBe('A');
    expect(deviceSeries(s, 'phone', s.currentStoreId)?.letter).toBe('B');
  });

  it('is idempotent — a registered device keeps its letter', () => {
    const once = register(shop(), 'counter');
    const twice = register(once, 'counter');
    expect(twice.devices).toHaveLength(1);
    expect(deviceSeries(twice, 'counter', twice.currentStoreId)?.letter).toBe('A');
  });

  it('hands out letters per store, independently', () => {
    let s = shop();
    s = upsertStore(s, { ...s.stores[0]!, id: 'st2', deviceCode: '2' });
    s = register(s, 'counter', s.stores[0]!.id);
    s = register(s, 'counter', 'st2');
    expect(deviceSeries(s, 'counter', 'st2')?.letter).toBe('A');
  });

  it('refuses a store whose series leaves no room for a letter', () => {
    let s = shop();
    s = upsertStore(s, { ...s.stores[0]!, prefix: 'SHR', deviceCode: '12' });
    const r = registerDevice(s, { deviceId: 'd', storeId: s.stores[0]!.id, label: 'd', at: AT });
    expect('error' in r && r.error).toMatch(/no room for a device letter/);
  });
});

describe('numbering on a device series', () => {
  it('numbers a registered device on its own letter', () => {
    const s = register(shop(), 'counter');
    expect(nextInvoiceNumber(s, s.currentStoreId, 'counter')).toMatch(/^SHR1A\/\d{4}\/00001$/);
  });

  it('gives two devices different numbers for bills taken at the same moment', () => {
    let s = register(shop(), 'counter');
    s = register(s, 'phone');
    const a = sale(s, 'counter');
    const b = sale(s, 'phone');
    expect(a.invoice.invoiceNo).not.toBe(b.invoice.invoiceNo);
    // And merged, both bills are kept with nothing flagged as a duplicate.
    const m = mergeStates(a.state, b.state);
    expect(m.state.invoices).toHaveLength(2);
    expect(m.state.recovered?.some((r) => r.kind === 'invoice-number') ?? false).toBe(false);
  });

  it('advances only the device counter, leaving the store series alone', () => {
    const s = register(shop(), 'counter');
    const one = sale(s, 'counter');
    const two = sale(one.state, 'counter');
    expect(two.invoice.invoiceNo).toMatch(/00002$/);
    expect(two.invoice.seq).toBe(2);
    expect(two.state.nextSeqByStore).toEqual(s.nextSeqByStore);
  });

  it('never reissues a number when a letter changes hands after a clash', () => {
    // counter billed three times on A; phone registered A at the same moment
    // elsewhere and lost the clash. Counters merge by the higher value, so
    // whoever bills on A next continues from 4.
    let counter = register(shop(), 'counter', undefined, '2026-09-13T09:00:00.000Z');
    for (let n = 0; n < 3; n += 1) counter = sale(counter, 'counter').state;
    const phone = register(shop(), 'phone', undefined, '2026-09-13T09:00:05.000Z');
    const merged = mergeStates(phone, counter).state;
    expect(deviceSeries(merged, 'counter', merged.currentStoreId)?.letter).toBe('A');
    expect(deviceSeries(merged, 'phone', merged.currentStoreId)).toBeNull();
    expect(nextInvoiceNumber(merged, merged.currentStoreId, 'counter')).toMatch(/00004$/);
  });

  it('falls back to the store series for an unregistered device', () => {
    const s = shop();
    expect(sale(s, 'nobody').invoice.invoiceNo).toMatch(/^SHR1\/\d{4}\/00001$/);
  });

  it('numbers an edited bill’s replacement on the editing device’s series', () => {
    const s = register(shop(), 'counter');
    const first = sale(s, 'counter');
    const bill = computeBill([{ lineId: 'e', item: toPriced(first.state.items[0]!), qty: 2 }], 'INCLUSIVE', NONE, false, true);
    const edited = commitEdit(first.state, {
      originalId: first.invoice.id, reason: 'Edited', bill, mode: 'INCLUSIVE', partyId: null,
      tenders: [{ method: 'CASH', amount: bill.totals.total }], staffId: 'u', staffName: 'U', deviceId: 'counter',
    });
    expect(edited.invoice.invoiceNo).toMatch(/^SHR1A\/\d{4}\/00002$/);
  });
});
