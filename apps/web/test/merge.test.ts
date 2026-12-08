import { basisPoints, paise, type BillDiscount } from '@myshop/domain';
import { describe, expect, it } from 'vitest';
import { balanceDrift, replayBalances, stockKey } from '../src/state/balances';
import { mergeStates, stable } from '../src/state/merge';
import {
  addExpense, addKhataPayment, adjustStock, commitSale, computeBill, deleteItem, newOrgState,
  removeExpense, toPriced, updateParty, upsertItem, type AppState, type StoredItem,
} from '../src/state/store';

const NONE: BillDiscount = { kind: 'PERCENT', bp: basisPoints(0) };
const item = (id: string, over: Partial<StoredItem> = {}): StoredItem => ({
  id, sku: id.toUpperCase(), unit: 'PCS', barcode: '', name: `Item ${id}`, hsn: '', category: 'Grocery',
  rateBp: 500, costPaise: '1000', retailPaise: '2000', wholesalePaise: null, wholesaleMinQty: null,
  askAtBilling: false, active: true, imageKey: null, ...over,
});

function base(): AppState {
  let s = newOrgState('Test');
  const loc = s.stockLocations[0]!.id;
  for (const id of ['a', 'b', 'c']) s = upsertItem(s, item(id), 20, loc);
  return { ...s, parties: [{ id: 'p-1', name: 'Ram', phone: '', isWholesale: false, address: '', note: '' }] };
}

function sell(s: AppState, lines: [string, number][], credit = false): AppState {
  const entries = lines.map(([id, qty], n) => ({ lineId: `l${n}`, item: toPriced(s.items.find((i) => i.id === id)!), qty }));
  const bill = computeBill(entries, 'INCLUSIVE', NONE, false, true);
  return commitSale(s, {
    bill, mode: 'INCLUSIVE', partyId: credit ? 'p-1' : null,
    tenders: [{ method: credit ? 'CREDIT' : 'CASH', amount: bill.totals.total }],
    staffId: 'u', staffName: 'U',
  }).state;
}

/** Every entry of `part`, with its multiplicity, is present in `whole`. */
function containsAll<T>(whole: readonly T[], part: readonly T[]): boolean {
  const count = new Map<string, number>();
  for (const r of whole) count.set(stable(r), (count.get(stable(r)) ?? 0) + 1);
  const need = new Map<string, number>();
  for (const r of part) need.set(stable(r), (need.get(stable(r)) ?? 0) + 1);
  return [...need].every(([k, n]) => (count.get(k) ?? 0) >= n);
}

const at = (s: string) => `2026-09-13T${s}.000Z`;

describe('nothing either device did is lost', () => {
  it('keeps the bills taken on both tills', () => {
    const b = base();
    const tillA = sell(b, [['a', 1]]);
    const tillB = sell(b, [['b', 2]]);
    const m = mergeStates(tillA, tillB).state;
    expect(m.invoices).toHaveLength(2);
    expect(containsAll(m.stock, tillA.stock)).toBe(true);
    expect(containsAll(m.stock, tillB.stock)).toBe(true);
  });

  it('keeps both stock movements when one bill sells the same item on two lines', () => {
    const b = base();
    const twice = sell(b, [['a', 1], ['a', 1]]);
    const saleMoves = twice.stock.filter((mv) => mv.reason === 'SALE');
    expect(saleMoves).toHaveLength(2);
    // Merged with a device that never saw this bill: both identical rows survive.
    const m = mergeStates(twice, b).state;
    expect(m.stock.filter((mv) => mv.reason === 'SALE')).toHaveLength(2);
  });

  it('keeps two look-alike entries made on two devices in the same millisecond', () => {
    // Same customer, same amount, same instant — genuinely two payments. Ids
    // carry a random part precisely so a content-keyed merge cannot count
    // them once.
    const b = base();
    const realNow = Date.now;
    Date.now = () => 1_789_000_000_000;
    try {
      const tillA = addKhataPayment(b, 'p-1', paise(500n));
      const tillB = addKhataPayment(b, 'p-1', paise(500n));
      expect(tillA.khata[0]!.id).not.toBe(tillB.khata[0]!.id);
      expect(mergeStates(tillA, tillB).state.khata).toHaveLength(2);
    } finally {
      Date.now = realNow;
    }
  });

  it('keeps khata entries written on both devices', () => {
    const b = base();
    const tillA = addKhataPayment(b, 'p-1', paise(100n));
    const tillB = sell(b, [['a', 1]], true);
    const m = mergeStates(tillA, tillB).state;
    expect(containsAll(m.khata, tillA.khata)).toBe(true);
    expect(containsAll(m.khata, tillB.khata)).toBe(true);
  });

  it('keeps items and customers added on either device', () => {
    const b = base();
    const tillA = upsertItem(b, item('new-a'), 0, b.stockLocations[0]!.id);
    const tillB = upsertItem(b, item('new-b'), 0, b.stockLocations[0]!.id);
    const ids = mergeStates(tillA, tillB).state.items.map((i) => i.id);
    expect(ids).toEqual(expect.arrayContaining(['new-a', 'new-b', 'a', 'b', 'c']));
  });
});

describe('when both devices changed the same record', () => {
  const withItem = (over: Partial<StoredItem>): AppState => ({ ...base(), items: [item('a', over)] });

  it('keeps the newer change', () => {
    const older = withItem({ retailPaise: '2500', updatedAt: at('10:00:00') });
    const newer = withItem({ retailPaise: '3000', updatedAt: at('10:05:00') });
    expect(mergeStates(older, newer).state.items[0]!.retailPaise).toBe('3000');
    expect(mergeStates(newer, older).state.items[0]!.retailPaise).toBe('3000');
  });

  it('sets the other change aside rather than dropping it', () => {
    const older = withItem({ retailPaise: '2500', updatedAt: at('10:00:00') });
    const newer = withItem({ retailPaise: '3000', updatedAt: at('10:05:00') });
    const m = mergeStates(older, newer);
    const kept = m.state.recovered!.find((r) => r.kind === 'item' && r.recordId === 'a')!;
    expect((kept.value as StoredItem).retailPaise).toBe('2500');
  });

  it('lets the cloud win a tie, still keeping the other version', () => {
    const local = withItem({ name: 'Local name', updatedAt: at('10:00:00') });
    const cloud = withItem({ name: 'Cloud name', updatedAt: at('10:00:00') });
    const m = mergeStates(local, cloud);
    expect(m.state.items[0]!.name).toBe('Cloud name');
    expect(m.setAside.map((r) => (r.value as StoredItem).name)).toContain('Local name');
  });

  it('sets nothing aside when both devices made the same change', () => {
    const same = withItem({ name: 'Same', updatedAt: at('10:00:00') });
    expect(mergeStates(same, { ...same }).setAside).toEqual([]);
  });

  it('does not record the same clash twice when merged again', () => {
    const older = withItem({ retailPaise: '2500', updatedAt: at('10:00:00') });
    const newer = withItem({ retailPaise: '3000', updatedAt: at('10:05:00') });
    const once = mergeStates(older, newer).state;
    const twice = mergeStates({ ...older, recovered: once.recovered }, once).state;
    expect(twice.recovered!.filter((r) => r.recordId === 'a')).toHaveLength(1);
  });

  it('merges a customer edit made through the real store function', () => {
    const b = base();
    const tillA = updateParty(b, { ...b.parties[0]!, phone: '98765 43210' });
    const m = mergeStates(tillA, b).state;
    expect(m.parties[0]!.phone).toBe('98765 43210');
  });
});

describe('deletions the owner asked for', () => {
  it('stay deleted when the other device still had the item', () => {
    const b = base();
    const tillA = deleteItem(b, 'c');
    const m = mergeStates(b, tillA).state;
    expect(m.items.map((i) => i.id)).not.toContain('c');
    // Its stock rows go with it, as they did on the device that deleted it.
    expect(m.stock.some((mv) => mv.itemId === 'c')).toBe(false);
  });

  it('give way to an edit made after the deletion — that edit is not lost', () => {
    const b = base();
    const deleted = { ...b, items: b.items.filter((i) => i.id !== 'c'), tombstones: [{ kind: 'item' as const, id: 'c', at: at('10:00:00') }] };
    const editedLater = { ...b, items: b.items.map((i) => (i.id === 'c' ? { ...i, name: 'Renamed', updatedAt: at('10:05:00') } : i)) };
    const m = mergeStates(editedLater, deleted).state;
    expect(m.items.find((i) => i.id === 'c')?.name).toBe('Renamed');
  });

  it('remove an expense everywhere, once removed on one device', () => {
    const b = addExpense(base(), { category: 'Rent', amountPaise: '500000', note: '' });
    const id = b.expenses[0]!.id;
    const tillA = removeExpense(b, id);
    expect(mergeStates(b, tillA).state.expenses).toHaveLength(0);
    expect(mergeStates(tillA, b).state.expenses).toHaveLength(0);
  });

  it('do not double an expense renamed on one device', () => {
    const b = addExpense(base(), { category: 'Rent', amountPaise: '500000', note: '' });
    const renamed = { ...b, expenses: b.expenses.map((e) => ({ ...e, category: 'Shop rent', updatedAt: at('11:00:00') })) };
    const m = mergeStates(renamed, b).state;
    expect(m.expenses).toHaveLength(1);
    expect(m.expenses[0]!.category).toBe('Shop rent');
  });
});

describe('the parts that belong to one device, or to both', () => {
  it('keeps this till on its own store', () => {
    const b = base();
    const m = mergeStates({ ...b, currentStoreId: 'mine' }, { ...b, currentStoreId: 'theirs' }).state;
    expect(m.currentStoreId).toBe('mine');
  });

  it('takes the higher invoice counter, so a number is never issued twice', () => {
    const b = base();
    const m = mergeStates(
      { ...b, nextSeqByStore: { st1: 5 }, nextSeqByDevice: { 'st1:A': 9 } },
      { ...b, nextSeqByStore: { st1: 7 }, nextSeqByDevice: { 'st1:A': 3, 'st1:B': 2 } },
    ).state;
    expect(m.nextSeqByStore).toEqual({ st1: 7 });
    expect(m.nextSeqByDevice).toEqual({ 'st1:A': 9, 'st1:B': 2 });
  });

  it('keeps two bills that share a number, and flags it', () => {
    const b = base();
    const tillA = sell(b, [['a', 1]]);
    const tillB = sell(b, [['b', 1]]);
    const m = mergeStates(tillA, tillB);
    expect(m.state.invoices).toHaveLength(2);
    expect(m.state.invoices[0]!.invoiceNo).toBe(m.state.invoices[1]!.invoiceNo);
    expect(m.state.recovered!.some((r) => r.kind === 'invoice-number')).toBe(true);
  });

  it('gives a clashing device letter to whoever registered first', () => {
    const b = base();
    const first = { id: 'd-1', storeId: 'st1', letter: 'A', registeredAt: at('09:00:00'), label: 'counter' };
    const second = { id: 'd-2', storeId: 'st1', letter: 'A', registeredAt: at('09:00:05'), label: 'phone' };
    const m = mergeStates({ ...b, devices: [second] }, { ...b, devices: [first] }).state;
    expect(m.devices!.find((d) => d.id === 'd-1')!.letter).toBe('A');
    expect(m.devices!.find((d) => d.id === 'd-2')!.letter).toBeNull();
  });
});

describe('merging settles', () => {
  it('reports nothing to upload when this device already matches the cloud', () => {
    const b = sell(base(), [['a', 1]]);
    const once = mergeStates(b, b).state;
    expect(mergeStates(once, once).changedFromCloud).toBe(false);
  });

  it('gives the same shop whichever device merges first', () => {
    // Same CONTENTS: every bill, khata entry and stock movement, and the same
    // records. Not the same sequence — entries stamped in the same millisecond
    // keep whichever order the cloud had, and that order carries no meaning.
    const b = base();
    const tillA = sell(adjustStock(b, b.stockLocations[0]!.id, 'a', 3, 'found'), [['a', 1]]);
    const tillB = addKhataPayment(sell(b, [['b', 2]], true), 'p-1', paise(50n));
    const ab = mergeStates(tillA, tillB).state;
    const ba = mergeStates(tillB, tillA).state;
    const contents = (rows: readonly unknown[]) => rows.map((r) => stable(r)).sort();
    expect(contents(ab.invoices)).toEqual(contents(ba.invoices));
    expect(contents(ab.khata)).toEqual(contents(ba.khata));
    expect(contents(ab.stock)).toEqual(contents(ba.stock));
    expect(contents(ab.items)).toEqual(contents(ba.items));
    expect(contents(ab.parties)).toEqual(contents(ba.parties));
  });

  it('is stable when merged into itself again', () => {
    const b = base();
    const m = mergeStates(sell(b, [['a', 1]]), sell(b, [['b', 1]])).state;
    expect(stable(mergeStates(m, m).state)).toBe(stable(m));
  });
});

describe('after random work on two devices, nothing is lost', () => {
  function rng(seed: number): () => number {
    let x = seed >>> 0;
    return () => { x ^= x << 13; x >>>= 0; x ^= x >> 17; x ^= x << 5; x >>>= 0; return x / 0x100000000; };
  }

  function work(start: AppState, seed: number, steps: number): AppState {
    const r = rng(seed);
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
    let s = start;
    for (let n = 0; n < steps; n += 1) {
      const live = s.items.filter((i) => i.active).map((i) => i.id);
      const roll = r();
      if (roll < 0.35 && live.length > 0) s = sell(s, [[pick(live), 1 + Math.floor(r() * 3)]], r() < 0.3);
      else if (roll < 0.5) s = addKhataPayment(s, 'p-1', paise(BigInt(1 + Math.floor(r() * 5000))));
      else if (roll < 0.65 && live.length > 0) s = adjustStock(s, s.stockLocations[0]!.id, pick(live), Math.floor(r() * 9) - 4, 'fuzz');
      else if (roll < 0.8) s = upsertItem(s, item(`i-${seed}-${n}`), Math.floor(r() * 10), s.stockLocations[0]!.id);
      else if (roll < 0.9 && live.length > 0) {
        const it = s.items.find((i) => i.id === pick(live))!;
        s = upsertItem(s, { ...it, retailPaise: String(1000 + Math.floor(r() * 9000)) }, 0, s.stockLocations[0]!.id);
      } else s = addExpense(s, { category: 'Rent', amountPaise: String(Math.floor(r() * 90000)), note: `${seed}-${n}` });
    }
    return s;
  }

  it.each([1, 2, 3, 7, 42, 99, 1337, 2026])('holds for seed %i', (seed) => {
    const b = base();
    const tillA = work(b, seed, 40);
    const tillB = work(b, seed * 7919 + 1, 40);
    const m = mergeStates(tillA, tillB).state;

    for (const side of [tillA, tillB]) {
      expect(containsAll(m.invoices, side.invoices), `invoices, seed ${seed}`).toBe(true);
      expect(containsAll(m.khata, side.khata), `khata, seed ${seed}`).toBe(true);
      expect(containsAll(m.stock, side.stock), `stock, seed ${seed}`).toBe(true);
      const ids = new Set(m.items.map((i) => i.id));
      for (const i of side.items) expect(ids.has(i.id), `item ${i.id}, seed ${seed}`).toBe(true);
      const expIds = new Set(m.expenses.map((e) => e.id));
      for (const e of side.expenses) expect(expIds.has(e.id), `expense ${e.id}, seed ${seed}`).toBe(true);
    }
    // Merging again changes nothing.
    expect(mergeStates(m, m).changedFromCloud).toBe(false);
  });
});

describe('stored balances after a merge', () => {
  it('match a replay of the merged ledgers, not either device’s own figures', () => {
    const b = base();
    const loc = b.stockLocations[0]!.id;
    const tillA = addKhataPayment(sell(b, [['a', 3]], true), 'p-1', paise(500n));
    const tillB = sell(deleteItem(sell(b, [['a', 2], ['b', 1]], true), 'c'), [['b', 4]]);
    const m = mergeStates(tillA, tillB).state;
    expect(balanceDrift(m.balances, replayBalances(m))).toEqual([]);
    // Both tills sold item a: 20 − 3 − 2.
    expect(m.balances.stock[stockKey(loc, 'a')]).toBe(15);
    expect(m.balances.stock[stockKey(loc, 'c')]).toBeUndefined();
  });

  it('do not make an identical copy look changed', () => {
    const s = sell(base(), [['a', 1]], true);
    expect(mergeStates(s, s).changedFromCloud).toBe(false);
  });
});
