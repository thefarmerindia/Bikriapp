/**
 * One product made of others.
 *
 * A gift set assembled from a jar and two lids is one thing to the customer
 * and three things in the stockroom. These tests are about which of them moves
 * when the set is sold, what it cost the shop, and what comes back if the bill
 * is cancelled.
 */
import { basisPoints, type BillDiscount } from '@myshop/domain';
import { describe, expect, it } from 'vitest';
import { balanceDrift, replayBalances } from '../src/state/balances';
import { mergeStates } from '../src/state/merge';
import {
  assemble, commitEdit, commitSale, computeBill, mappingOn, newOrgState, partsCostOf, recipeOf, saveSettings,
  sellableOf, setRecipe, setsFromParts, stockOf, toPriced, upsertItem,
  type AppState, type StoredItem,
} from '../src/state/store';

const NO_DISCOUNT: BillDiscount = { kind: 'PERCENT', bp: basisPoints(0) };

const item = (id: string, cost: number, retail: number): StoredItem => ({
  id, sku: id.toUpperCase(), unit: 'PCS', barcode: '', name: `Item ${id}`, hsn: '1101',
  category: 'Grocery', rateBp: 500, costPaise: String(cost), retailPaise: String(retail),
  wholesalePaise: null, wholesaleMinQty: null, askAtBilling: false, active: true, imageKey: null,
});

/**
 * SET is made of one JAR and two LIDs.
 *
 * The set has no stock of its own unless a test gives it some — which is the
 * case this whole feature exists for.
 */
function shop(sets = 0): AppState {
  let s = newOrgState('Test');
  const at = s.stockLocations[0]!.id;
  s = upsertItem(s, item('set', 30000, 60000), sets, at);
  s = upsertItem(s, item('jar', 12000, 20000), 10, at);
  s = upsertItem(s, item('lid', 2000, 5000), 9, at);
  s = saveSettings(s, { ...s.settings, productMapping: true });
  return setRecipe(s, 'set', [{ itemId: 'jar', qty: 1 }, { itemId: 'lid', qty: 2 }]);
}

const loc = (s: AppState) => s.stockLocations[0]!.id;

function sell(s: AppState, qtys: Record<string, number>) {
  const entries = Object.entries(qtys).map(([id, qty], n) => ({
    lineId: `l${n}`, item: toPriced(s.items.find((i) => i.id === id)!), qty,
  }));
  const bill = computeBill(entries, 'INCLUSIVE', NO_DISCOUNT, false, true);
  return commitSale(s, {
    bill, mode: 'INCLUSIVE', partyId: null,
    tenders: [{ method: 'CASH', amount: bill.totals.total }],
    staffId: 'u-1', staffName: 'Ramesh',
  });
}

describe('declaring what a product is made of', () => {
  it('is off until the shop turns product mapping on', () => {
    const plain = newOrgState('Test');
    expect(mappingOn(plain)).toBe(false);
    const written = setRecipe(plain, 'set', [{ itemId: 'jar', qty: 1 }]);
    // The row is stored; it simply does not apply.
    expect(written.recipes).toHaveLength(1);
    expect(recipeOf(written, 'set')).toBeNull();
    expect(recipeOf(saveSettings(written, { ...written.settings, productMapping: true }), 'set')).not.toBeNull();
  });

  it('drops a part of none, and refuses to make a thing out of itself', () => {
    const s = setRecipe(shop(), 'set', [
      { itemId: 'jar', qty: 1 }, { itemId: 'lid', qty: 0 }, { itemId: 'set', qty: 1 },
    ]);
    expect(recipeOf(s, 'set')!.parts).toEqual([{ itemId: 'jar', qty: 1 }]);
  });

  it('removes the recipe when the last part goes', () => {
    const s = setRecipe(shop(), 'set', []);
    expect(recipeOf(s, 'set')).toBeNull();
    expect(s.recipes).toEqual([]);
  });
});

describe('what can still be sold', () => {
  it('counts whole sets only, limited by whatever runs out first', () => {
    // 10 jars and 9 lids at two lids a set → four sets, not four and a half.
    expect(setsFromParts(shop(), loc(shop()), 'set')).toBe(4);
  });

  it('adds what is on the shelf to what the parts can make', () => {
    const s = shop(3);
    expect(sellableOf(s, loc(s), 'set')).toEqual({ own: 3, fromParts: 4, total: 7 });
  });

  it('is nothing for an item with no recipe — the parts of others are not its own', () => {
    const s = shop();
    expect(sellableOf(s, loc(s), 'jar')).toEqual({ own: 10, fromParts: 0, total: 10 });
  });

  it('is zero once a part is out, however many of the others are left', () => {
    let s = shop();
    s = sell(s, { lid: 9 }).state;
    expect(setsFromParts(s, loc(s), 'set')).toBe(0);
    expect(stockOf(s, loc(s), 'jar')).toBe(10);
  });

  it('does not expand a part that is itself made of others', () => {
    // JAR is declared as made of two LIDs. SET still counts jars, not lids.
    const s = setRecipe(shop(), 'jar', [{ itemId: 'lid', qty: 2 }]);
    expect(setsFromParts(s, loc(s), 'set')).toBe(4);
  });
});

describe('selling one', () => {
  it('takes the parts when there is none on the shelf', () => {
    const s = sell(shop(), { set: 2 }).state;
    expect(stockOf(s, loc(s), 'set')).toBe(0);
    expect(stockOf(s, loc(s), 'jar')).toBe(8);
    expect(stockOf(s, loc(s), 'lid')).toBe(5);
  });

  it('takes what is on the shelf first, and makes up the rest', () => {
    const s = sell(shop(1), { set: 3 }).state;
    expect(stockOf(s, loc(s), 'set')).toBe(0);
    // Two made up: two jars, four lids.
    expect(stockOf(s, loc(s), 'jar')).toBe(8);
    expect(stockOf(s, loc(s), 'lid')).toBe(5);
  });

  it('leaves an ordinary product alone', () => {
    const s = sell(shop(), { jar: 2 }).state;
    expect(stockOf(s, loc(s), 'jar')).toBe(8);
    expect(stockOf(s, loc(s), 'lid')).toBe(9);
  });

  it('writes what it took onto the bill, naming the item it went into', () => {
    const { state, invoice } = sell(shop(1), { set: 3 });
    expect(invoice.lines[0]!.taken).toEqual([
      { itemId: 'set', qty: 1 }, { itemId: 'jar', qty: 2 }, { itemId: 'lid', qty: 4 },
    ]);
    const notes = state.stock.filter((m) => m.ref === invoice.invoiceNo).map((m) => m.note);
    expect(notes).toEqual([undefined, 'for SET', 'for SET']);
  });

  it('says nothing extra on an ordinary line', () => {
    const { invoice } = sell(shop(), { jar: 1 });
    expect(invoice.lines[0]!.taken).toBeUndefined();
  });

  it('does not let two lines of the same set claim the same one off the shelf', () => {
    const s = sell(shop(1), { set: 1 }).state;
    const again = sell(s, { set: 1 }).state;
    // The first line took the only one on the shelf; the second was made up.
    expect(stockOf(again, loc(again), 'set')).toBe(0);
    expect(stockOf(again, loc(again), 'jar')).toBe(9);
    expect(stockOf(again, loc(again), 'lid')).toBe(7);
  });

  it('goes through when the parts are short too, as an ordinary item does', () => {
    const s = sell(shop(), { set: 6 }).state;
    expect(stockOf(s, loc(s), 'lid')).toBe(-3);
  });

  it('ignores the recipe entirely while mapping is off', () => {
    const off = saveSettings(shop(), { ...shop().settings, productMapping: false });
    const s = sell(off, { set: 1 }).state;
    expect(stockOf(s, loc(s), 'set')).toBe(-1);
    expect(stockOf(s, loc(s), 'jar')).toBe(10);
  });
});

describe('what it cost the shop', () => {
  it('is the parts’ cost when the set was made up out of them', () => {
    const { invoice } = sell(shop(), { set: 1 });
    // One jar at 120.00 and two lids at 20.00 → 160.00, not the set's 300.00.
    expect(invoice.lines[0]!.costPaise).toBe('16000');
  });

  it('is the set’s own cost when it came off the shelf', () => {
    const { invoice } = sell(shop(1), { set: 1 });
    expect(invoice.lines[0]!.costPaise).toBe('30000');
  });

  it('is both, on a line that was part shelf and part parts', () => {
    const { invoice } = sell(shop(1), { set: 3 });
    // 300.00 for the one on the shelf, 160.00 each for the two made up.
    expect(invoice.lines[0]!.costPaise).toBe('62000');
  });

  it('is unchanged for an ordinary product', () => {
    const { invoice } = sell(shop(), { jar: 2 });
    expect(invoice.lines[0]!.costPaise).toBe('24000');
  });
});

describe('cancelling a bill that took parts', () => {
  const replacement = (s: AppState, originalId: string) => {
    const entries = [{ lineId: 'e0', item: toPriced(s.items.find((i) => i.id === 'jar')!), qty: 1 }];
    const bill = computeBill(entries, 'INCLUSIVE', NO_DISCOUNT, false, true);
    return commitEdit(s, {
      bill, mode: 'INCLUSIVE', partyId: null,
      tenders: [{ method: 'CASH', amount: bill.totals.total }],
      staffId: 'u-1', staffName: 'Ramesh', originalId, reason: 'Wrong item',
    });
  };

  it('gives back the parts, not the set', () => {
    const sold = sell(shop(), { set: 2 });
    const after = replacement(sold.state, sold.invoice.id).state;
    // Two jars back less the one on the replacement bill; four lids back.
    expect(stockOf(after, loc(after), 'jar')).toBe(9);
    expect(stockOf(after, loc(after), 'lid')).toBe(9);
    expect(stockOf(after, loc(after), 'set')).toBe(0);
  });

  it('gives back what the bill took even after the recipe changes', () => {
    const sold = sell(shop(), { set: 1 });
    // The set is re-declared as three lids and no jar, after the sale.
    const rewritten = setRecipe(sold.state, 'set', [{ itemId: 'lid', qty: 3 }]);
    const after = replacement(rewritten, sold.invoice.id).state;
    expect(stockOf(after, loc(after), 'jar')).toBe(10 - 1 + 1 - 1);
    expect(stockOf(after, loc(after), 'lid')).toBe(9);
  });

  it('leaves the ledger and the stored balances saying the same thing', () => {
    const sold = sell(shop(1), { set: 3 });
    const after = replacement(sold.state, sold.invoice.id).state;
    expect(balanceDrift(after.balances, replayBalances({ stock: after.stock, khata: after.khata }))).toEqual([]);
  });
});

describe('two devices', () => {
  it('keep the newer recipe and set the other aside', () => {
    const base = shop();
    const counter = setRecipe(base, 'set', [{ itemId: 'jar', qty: 1 }]);
    const phone = setRecipe(base, 'set', [{ itemId: 'lid', qty: 4 }]);
    const merged = mergeStates(counter, phone);
    expect(merged.state.recipes).toHaveLength(1);
    expect(merged.setAside.some((r) => r.kind === 'recipe')).toBe(true);
  });

  it('keep recipes written for different items at the same time', () => {
    // From a shop with no recipe at all, so this is about two writes that do
    // not touch each other rather than about which of two edits is newer.
    const base = setRecipe(shop(), 'set', []);
    const counter = setRecipe(base, 'set', [{ itemId: 'jar', qty: 2 }]);
    const phone = setRecipe(base, 'jar', [{ itemId: 'lid', qty: 5 }]);
    const merged = mergeStates(counter, phone).state;
    expect(recipeOf(merged, 'set')!.parts).toEqual([{ itemId: 'jar', qty: 2 }]);
    expect(recipeOf(merged, 'jar')!.parts).toEqual([{ itemId: 'lid', qty: 5 }]);
  });

  it('are absent from a document that never had one', () => {
    const plain = newOrgState('Test');
    expect(mergeStates(plain, plain).state.recipes).toBeUndefined();
  });
});

describe('building sets ahead of time', () => {
  it('turns the parts into stock of the set itself', () => {
    const s = assemble(shop(), loc(shop()), 'set', 3);
    expect(stockOf(s, loc(s), 'set')).toBe(3);
    expect(stockOf(s, loc(s), 'jar')).toBe(7);
    expect(stockOf(s, loc(s), 'lid')).toBe(3);
  });

  it('moves both halves under one id, so it reads as one act', () => {
    const s = assemble(shop(), loc(shop()), 'set', 1);
    const moves = s.stock.filter((m) => m.reason === 'ASSEMBLY');
    expect(new Set(moves.map((m) => m.assemblyId)).size).toBe(1);
    expect(moves.map((m) => m.delta)).toEqual([-1, -2, 1]);
    expect(moves.at(-1)!.note).toBe('built from parts');
  });

  it('refuses what the parts cannot make, rather than going negative', () => {
    const s = shop();
    expect(() => assemble(s, loc(s), 'set', 5)).toThrow('can build 4, not 5');
    // Nothing moved.
    expect(stockOf(s, loc(s), 'jar')).toBe(10);
  });

  it('refuses an item that is not made of anything', () => {
    const s = shop();
    expect(() => assemble(s, loc(s), 'jar', 1)).toThrow('not made of anything');
  });

  it('refuses nonsense quantities', () => {
    const s = shop();
    expect(() => assemble(s, loc(s), 'set', 0)).toThrow('how many');
    expect(() => assemble(s, loc(s), 'set', 1.5)).toThrow('how many');
  });

  it('leaves the built sets sellable as ordinary stock', () => {
    let s = assemble(shop(), loc(shop()), 'set', 2);
    // Two built, and the eight jars and five lids left can still make two more.
    expect(sellableOf(s, loc(s), 'set')).toEqual({ own: 2, fromParts: 2, total: 4 });
    s = sell(s, { set: 2 }).state;
    // Sold off the shelf: the remaining parts are untouched.
    expect(stockOf(s, loc(s), 'set')).toBe(0);
    expect(stockOf(s, loc(s), 'jar')).toBe(8);
  });

  it('keeps the stored balances and the ledger saying the same thing', () => {
    const s = assemble(shop(), loc(shop()), 'set', 4);
    expect(balanceDrift(s.balances, replayBalances({ stock: s.stock, khata: s.khata }))).toEqual([]);
  });

  it('knows what the parts of one cost', () => {
    // A jar at 120.00 and two lids at 20.00.
    expect(partsCostOf(shop(), 'set')).toBe(16000n);
    expect(partsCostOf(shop(), 'jar')).toBe(0n);
  });

  it('is not available while product mapping is off', () => {
    const off = saveSettings(shop(), { ...shop().settings, productMapping: false });
    expect(() => assemble(off, loc(off), 'set', 1)).toThrow('not made of anything');
  });
});
