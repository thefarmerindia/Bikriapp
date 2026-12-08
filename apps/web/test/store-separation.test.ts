/**
 * Two stores under one account behave as two shops.
 *
 * Reported 2026-09-14: a second store with its own stock showed the first
 * store's products, bills and customers. Stock was already separate; the
 * product list, customers and the Sales list were not, and employees could not
 * be pinned to a store at all (the server wanted UUIDs, stores are `st1`).
 */
import { basisPoints, type BillDiscount } from '@myshop/domain';
import { describe, expect, it } from 'vitest';
import { fromStoreKeys, storeKey, toStoreKeys } from '../src/lib/storeKey';
import { mergeStates } from '../src/state/merge';
import { recordPurchase, startTracking } from '../src/state/money';
import {
  addParty, commitSale, computeBill, importItems, listItemsAt, listingOf, newOrgState, partiesFor,
  toPriced, transferStock, upsertItem, upsertLocation, upsertStore, type AppState, type StoredItem,
} from '../src/state/store';

const NONE: BillDiscount = { kind: 'PERCENT', bp: basisPoints(0) };
const item = (id: string): StoredItem => ({
  id, sku: id.toUpperCase(), unit: 'PCS', barcode: '', name: `Item ${id}`, hsn: '', category: 'Grocery',
  rateBp: 500, costPaise: '1000', retailPaise: '2000', wholesalePaise: null, wholesaleMinQty: null,
  askAtBilling: false, active: true, imageKey: null,
});

/** A shop made before per-store lists: items and a customer with no store, then a second store. */
function twoStores(): AppState {
  let s = newOrgState('TheFarmer');
  for (const id of ['atta', 'oil']) s = upsertItem(s, item(id), 50, s.stockLocations[0]!.id);
  // Written as an older build would have: no locationIds, no storeId.
  s = {
    ...s,
    items: s.items.map(({ locationIds: _l, ...rest }) => ({ ...rest, updatedAt: '2026-09-01T00:00:00.000Z' })),
    parties: [{ id: 'p-old', name: 'Ram', phone: '9876543210', isWholesale: false, address: '', note: '' }],
  };
  s = upsertLocation(s, { id: 'loc-eco', name: 'E-commerce — stock', active: true });
  s = upsertStore(s, {
    id: 'st-eco', name: 'TheFarmer E-commerce', line2: '', stockLocationId: 'loc-eco', gstin: '',
    prefix: 'ECO', deviceCode: '1', active: true,
  });
  return s;
}

const FIRST = 'loc1';
const at = (s: AppState, store: string): AppState => ({ ...s, currentStoreId: store });
const listedIds = (s: AppState, loc: string) => s.items.filter((i) => listingOf(s)(i, loc)).map((i) => i.id);

describe('products', () => {
  it('keeps products made before per-store lists at the first store only', () => {
    const s = twoStores();
    expect(listedIds(s, FIRST)).toEqual(['atta', 'oil']);
    expect(listedIds(s, 'loc-eco')).toEqual([]);
  });

  it('keeps an older product on a second store that already had stock of it', () => {
    let s = twoStores();
    s = { ...s, stock: [...s.stock, { itemId: 'oil', delta: 5, locationId: 'loc-eco', reason: 'ADJUSTMENT', at: '2026-09-01T00:00:00.000Z', ref: null }] };
    expect(listedIds(s, 'loc-eco')).toEqual(['oil']);
  });

  it('puts a new product only on the store it was added in, and an edit keeps that', () => {
    let s = upsertItem(at(twoStores(), 'st-eco'), item('ghee'), 10, 'loc-eco');
    expect(listedIds(s, 'loc-eco')).toEqual(['ghee']);
    expect(listedIds(s, FIRST)).not.toContain('ghee');
    // The editor's copy has no listing on it; the edit must not unlist the product.
    const { locationIds: _dropped, ...copy } = s.items.find((i) => i.id === 'ghee')!;
    s = upsertItem(s, { ...copy, name: 'Desi ghee' }, 0, 'loc-eco');
    expect(listedIds(s, 'loc-eco')).toEqual(['ghee']);
  });

  it('adds products from another store without taking them off it', () => {
    const s = listItemsAt(twoStores(), ['atta'], 'loc-eco');
    expect(listedIds(s, 'loc-eco')).toEqual(['atta']);
    expect(listedIds(s, FIRST)).toEqual(['atta', 'oil']);
  });

  it('importing a sheet into the second store lists its rows there, and new ones only there', () => {
    const s0 = twoStores();
    const s = importItems(at(s0, 'st-eco'), [
      { item: { ...s0.items.find((i) => i.id === 'atta')!, retailPaise: '2100' }, openingQty: 0 },
      { item: item('dal'), openingQty: 12 },
    ], 'loc-eco');
    expect(listedIds(s, 'loc-eco').sort()).toEqual(['atta', 'dal']);
    expect(listedIds(s, FIRST)).toEqual(['atta', 'oil']);
  });

  it('a transfer puts the product on the receiving store’s list', () => {
    const s = transferStock(twoStores(), { fromLocationId: FIRST, toLocationId: 'loc-eco', itemId: 'oil', qty: 3, note: '' });
    expect(listedIds(s, 'loc-eco')).toEqual(['oil']);
  });

  it('stock bought for a store puts the product on its list', () => {
    const started = startTracking(at(twoStores(), 'st-eco'), { cashPaise: 0n, bankPaise: 100000n, staffName: 'O' });
    if ('error' in started) throw new Error(started.error);
    const r = recordPurchase(started.state, {
      supplier: '', billNo: '', lines: [{ itemId: 'atta', qty: 4, unitCostPaise: 900n }], paidPaise: 3600n,
      gstPaise: 0n, account: 'BANK', note: '', updateCost: false, staffName: 'O',
    });
    if ('error' in r) throw new Error(r.error);
    expect(listedIds(r.state, 'loc-eco')).toEqual(['atta']);
  });

  it('survives a merge between two devices', () => {
    const base = twoStores();
    const counter = listItemsAt(base, ['atta'], 'loc-eco');
    const m = mergeStates(counter, base).state;
    expect(listedIds(m, 'loc-eco')).toEqual(['atta']);
  });
});

describe('customers and udhar', () => {
  it('keeps customers made before per-store lists at the first store', () => {
    const s = twoStores();
    expect(partiesFor(s, 'st1').map((p) => p.id)).toEqual(['p-old']);
    expect(partiesFor(s, 'st-eco')).toEqual([]);
  });

  it('keeps an older customer at a store that has already billed them', () => {
    let s = at(twoStores(), 'st-eco');
    s = upsertItem(s, item('ghee'), 10, 'loc-eco');
    const b = computeBill([{ lineId: 'l', item: toPriced(s.items.find((i) => i.id === 'ghee')!), qty: 1 }], 'INCLUSIVE', NONE, false, true);
    s = commitSale(s, { bill: b, mode: 'INCLUSIVE', partyId: 'p-old', tenders: [{ method: 'CREDIT', amount: b.totals.total }], staffId: 'u', staffName: 'U' }).state;
    expect(partiesFor(s, 'st-eco').map((p) => p.id)).toEqual(['p-old']);
  });

  it('a customer added at one store belongs to that store', () => {
    const { state } = addParty(at(twoStores(), 'st-eco'), { name: 'Online buyer', phone: '9000000001', isWholesale: false, address: '', note: '' });
    expect(partiesFor(state, 'st-eco').map((p) => p.name)).toEqual(['Online buyer']);
    expect(partiesFor(state, 'st1').map((p) => p.name)).toEqual(['Ram']);
  });

  it('the same phone at another store is a new customer there, not the first store’s', () => {
    const s0 = at(twoStores(), 'st-eco');
    const { state, party } = addParty(s0, { name: 'Ram online', phone: '9876543210', isWholesale: false, address: '', note: '' });
    expect(party.id).not.toBe('p-old');
    expect(party.storeId).toBe('st-eco');
    expect(state.parties).toHaveLength(2);
  });
});

describe('employees pinned to a store', () => {
  // The server's check (zod .uuid()) and Postgres's uuid type both need this shape.
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  it('sends each store as a UUID the server accepts', () => {
    for (const id of ['st1', 'st-1789323676679', 'x']) expect(storeKey(id)).toMatch(UUID);
  });

  it('gives the same store the same UUID every time, and different stores different ones', () => {
    expect(storeKey('st-eco')).toBe(storeKey('st-eco'));
    expect(storeKey('st1')).not.toBe(storeKey('st2'));
  });

  it('names them back as this shop’s stores, and keeps “every store” as it is', () => {
    const stores = twoStores().stores;
    expect(fromStoreKeys(toStoreKeys(['st-eco']), stores)).toEqual(['st-eco']);
    expect(fromStoreKeys(toStoreKeys(null), stores)).toBeNull();
    expect(fromStoreKeys([storeKey('st-gone')], stores)).toEqual([]);
  });
});
