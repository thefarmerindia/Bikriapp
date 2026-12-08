import { describe, expect, it, beforeEach } from 'vitest';
import { STATE_VERSION, loadState, stockOf } from '../src/state/store';
import { balanceDrift, replayBalances } from '../src/state/balances';

/**
 * An old shop must arrive at TODAY'S shape with everything intact — a migration
 * that quietly dropped a price or a name would be discovered by a shopkeeper,
 * not by us. v8 -> v9 added `askAtBilling`; v9 -> v10 added stored balances.
 *
 * The chain is asserted against `STATE_VERSION` rather than a number, so the
 * next migration inherits this test instead of breaking it.
 */
const V8 = {
  version: 8,
  settings: { shopName: 'Migration Test', lists: {} },
  items: [{
    id: 'i1', sku: 'SVC', unit: 'PCS', barcode: '', name: 'Tailoring', hsn: '',
    category: 'Service', rateBp: 500, costPaise: '4000', retailPaise: '12345',
    wholesalePaise: null, wholesaleMinQty: null, active: true, imageKey: null,
  }],
  stores: [], invoices: [], parties: [], expenses: [],
  stock: [
    { itemId: 'i1', delta: 40, locationId: 'loc1', reason: 'OPENING', at: '2026-01-01T00:00:00.000Z', ref: null },
    { itemId: 'i1', delta: -6, locationId: 'loc1', reason: 'SALE', at: '2026-02-01T00:00:00.000Z', ref: null },
  ],
  khata: [
    { id: 'k1', partyId: 'p1', direction: 'DEBIT', amountPaise: '5000', note: '', eventTime: '2026-02-01T00:00:00.000Z', refInvoiceNo: null },
  ],
  stockLocations: [{ id: 'loc1', name: 'Shop', address: '' }],
  currentStoreId: null, staff: [],
};

describe('migrating an old shop to the current shape', () => {
  beforeEach(() => localStorage.clear());

  it('runs the whole chain and keeps every field', () => {
    localStorage.setItem('myshop.cache.org1', JSON.stringify(V8));
    const out = loadState('org1');

    expect(out.version).toBe(STATE_VERSION);
    const item = out.items[0]!;
    expect(item.askAtBilling).toBe(false);
    expect(item.retailPaise).toBe('12345');
    expect(item.costPaise).toBe('4000');
    expect(item.name).toBe('Tailoring');
    expect(out.settings.shopName).toBe('Migration Test');
  });

  it('arrives with balances that match the ledger it brought', () => {
    localStorage.setItem('myshop.cache.org1', JSON.stringify(V8));
    const out = loadState('org1');

    // 40 in, 6 sold. The number a v9 build would have computed on every read.
    expect(stockOf(out, 'loc1', 'i1')).toBe(34);
    expect(balanceDrift(out.balances, replayBalances(out))).toEqual([]);
  });

  it('keeps the ledger itself — balances are derived, never a replacement', () => {
    localStorage.setItem('myshop.cache.org1', JSON.stringify(V8));
    const out = loadState('org1');
    expect(out.stock).toHaveLength(2);
    expect(out.khata).toHaveLength(1);
  });

  it('a saved current document survives a reload', () => {
    // The regression that started all of this: loadState fell through to
    // newOrgState for its OWN version, so the cache was never a cache and an
    // offline shop saw an empty catalogue. See HISTORY, 2026-09-11.
    localStorage.setItem('myshop.cache.org1', JSON.stringify(V8));
    const first = loadState('org1');
    localStorage.setItem('myshop.cache.org1', JSON.stringify(first));

    const second = loadState('org1');
    expect(second.items.map((i) => i.sku)).toEqual(['SVC']);
    expect(stockOf(second, 'loc1', 'i1')).toBe(34);
  });
});
