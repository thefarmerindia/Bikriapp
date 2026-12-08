import { basisPoints, paise, type BillDiscount } from '@myshop/domain';

/** BillDiscount has no "none" case; a zero percentage is how you say it. */
const NO_DISCOUNT: BillDiscount = { kind: 'PERCENT', bp: basisPoints(0) };
import { describe, expect, it } from 'vitest';
import {
  applyKhata, applyMoves, balanceDrift, emptyBalances, forgetItem,
  replayBalances, splitStockKey, stockKey,
} from '../src/state/balances';
import {
  addKhataPayment, adjustStock, adoptDocument, balanceOf, commitSale, computeBill, deleteItem,
  emptyState, importItems, newOrgState, stockEverywhere, stockOf, toPriced, transferStock,
  upsertItem, type AppState, type StoredItem,
} from '../src/state/store';

/* ------------------------------------------------------------- fixtures -- */

const item = (id: string, over: Partial<StoredItem> = {}): StoredItem => ({
  id, sku: id.toUpperCase(), unit: 'PCS', barcode: '', name: `Item ${id}`,
  hsn: '', category: 'Grocery', rateBp: 500, costPaise: '1000', retailPaise: '2000',
  wholesalePaise: null, wholesaleMinQty: null, askAtBilling: false, active: true,
  imageKey: null, ...over,
});

/** A shop with nothing in it — no seed catalogue, no seed ledger. */
function bareShop(): AppState {
  return newOrgState('Test Shop');
}

const LOC = 'loc1';

/* --------------------------------------------------------------- oracle -- */

/**
 * The invariant every test below rests on: what is stored equals what the
 * ledger says. `replayBalances` is the old O(history) arithmetic, kept
 * precisely so it can disagree if the stored version ever goes wrong.
 */
function expectNoDrift(state: AppState): void {
  expect(balanceDrift(state.balances, replayBalances(state))).toEqual([]);
}

describe('the invariant', () => {
  it('holds for a brand new shop', () => {
    expectNoDrift(bareShop());
  });

  it('holds for the seeded demo shop, which opens with stock', () => {
    const s = emptyState();
    expectNoDrift(s);
    // And the seed really does have something to get wrong.
    expect(Object.keys(s.balances.stock).length).toBeGreaterThan(0);
  });
});

/* ----------------------------------------------------------- operations -- */

describe('every operation that touches a ledger keeps the balance with it', () => {
  it('opening stock on a new item', () => {
    const s = upsertItem(bareShop(), item('i-1'), 48, LOC);
    expect(stockOf(s, LOC, 'i-1')).toBe(48);
    expectNoDrift(s);
  });

  it('an adjustment, up and down', () => {
    let s = upsertItem(bareShop(), item('i-1'), 10, LOC);
    s = adjustStock(s, LOC, 'i-1', 5, 'found a carton');
    s = adjustStock(s, LOC, 'i-1', -3, 'damaged');
    expect(stockOf(s, LOC, 'i-1')).toBe(12);
    expectNoDrift(s);
  });

  it('a zero adjustment changes nothing at all', () => {
    const s = upsertItem(bareShop(), item('i-1'), 10, LOC);
    expect(adjustStock(s, LOC, 'i-1', 0, 'typo')).toBe(s);
  });

  it('a bulk import, which opens stock for many items at once', () => {
    const rows = [1, 2, 3].map((n) => ({ item: item(`i-${n}`), openingQty: n * 10 }));
    const s = importItems(bareShop(), rows, LOC);
    expect(stockOf(s, LOC, 'i-2')).toBe(20);
    expectNoDrift(s);
  });

  it('an import row that opens with zero leaves no balance behind', () => {
    const s = importItems(bareShop(), [{ item: item('i-1'), openingQty: 0 }], LOC);
    expect(stockOf(s, LOC, 'i-1')).toBe(0);
    expect(Object.keys(s.balances.stock)).toEqual([]);
    expectNoDrift(s);
  });

  it('deleting an item that was never billed takes its balance too', () => {
    let s = upsertItem(bareShop(), item('i-1'), 10, LOC);
    s = upsertItem(s, item('i-2'), 7, LOC);
    s = deleteItem(s, 'i-1');
    expect(stockOf(s, LOC, 'i-1')).toBe(0);
    expect(stockOf(s, LOC, 'i-2')).toBe(7);
    expectNoDrift(s);
  });

  it('a khata payment reduces what is owed', () => {
    let s = bareShop();
    s = { ...s, parties: [{ id: 'p-1', name: 'Ram', phone: '', isWholesale: false, address: '', note: '' }] };
    s = addKhataPayment(s, 'p-1', paise(50_00n));
    expect(balanceOf(s, 'p-1')).toBe(-5000n);
    expectNoDrift(s);
  });

  it('a payment that exactly clears a debt leaves no row, not a zero', () => {
    let s = bareShop();
    s = { ...s, parties: [{ id: 'p-1', name: 'Ram', phone: '', isWholesale: false, address: '', note: '' }] };
    s = addKhataPayment(s, 'p-1', paise(100n));
    s = addKhataPayment(s, 'p-1', paise(-100n));
    expect(balanceOf(s, 'p-1')).toBe(0n);
    expect(Object.keys(s.balances.khata)).toEqual([]);
    expectNoDrift(s);
  });
});

describe('a transfer moves stock without creating or destroying any', () => {
  const twoLocations = (): AppState => {
    const s = bareShop();
    return {
      ...s,
      stockLocations: [
        ...s.stockLocations,
        { id: 'loc2', name: 'Godown', address: '' } as (typeof s.stockLocations)[number],
      ],
    };
  };

  it('leaves the org-wide total untouched', () => {
    let s = upsertItem(twoLocations(), item('i-1'), 30, LOC);
    const before = stockEverywhere(s, 'i-1');
    s = transferStock(s, { itemId: 'i-1', qty: 12, fromLocationId: LOC, toLocationId: 'loc2', note: '' });
    expect(stockOf(s, LOC, 'i-1')).toBe(18);
    expect(stockOf(s, 'loc2', 'i-1')).toBe(12);
    expect(stockEverywhere(s, 'i-1')).toBe(before);
    expectNoDrift(s);
  });

  it('keeps the two locations apart', () => {
    let s = upsertItem(twoLocations(), item('i-1'), 30, LOC);
    s = transferStock(s, { itemId: 'i-1', qty: 30, fromLocationId: LOC, toLocationId: 'loc2', note: '' });
    // Emptied, so the source key is gone rather than stored as zero.
    expect(s.balances.stock[stockKey(LOC, 'i-1')]).toBeUndefined();
    expect(stockOf(s, LOC, 'i-1')).toBe(0);
    expectNoDrift(s);
  });
});

/* ------------------------------------------------------------ the reads -- */

describe('the stored balance answers exactly what the ledger sum answered', () => {
  it('for stock at a location', () => {
    let s = upsertItem(bareShop(), item('i-1'), 10, LOC);
    s = adjustStock(s, LOC, 'i-1', 4, '');
    const fromLedger = s.stock
      .filter((m) => m.itemId === 'i-1' && m.locationId === LOC)
      .reduce((n, m) => n + m.delta, 0);
    expect(stockOf(s, LOC, 'i-1')).toBe(fromLedger);
  });

  it('for an item nobody has ever stocked', () => {
    expect(stockOf(bareShop(), LOC, 'nope')).toBe(0);
    expect(stockEverywhere(bareShop(), 'nope')).toBe(0);
  });

  it('for a customer who has never had credit', () => {
    expect(balanceOf(bareShop(), 'nobody')).toBe(0n);
  });
});

/* ----------------------------------------------------------- key safety -- */

describe('the stock key', () => {
  it('round-trips ids that contain hyphens and UUIDs', () => {
    const loc = '284e0581-d6b5-4a08-83e2-70b80ebcb40a';
    const it = 'i-68e0e254-6ac3-45c7-9e12-278f1e07816d';
    expect(splitStockKey(stockKey(loc, it))).toEqual({ locationId: loc, itemId: it });
  });

  it('cannot confuse two different pairs that share a prefix', () => {
    // "loc1" + "2:x" and "loc12" + ":x" must never land on the same key.
    expect(stockKey('loc1', '2-x')).not.toBe(stockKey('loc12', '-x'));
  });
});

/* ---------------------------------------------------------- replay/drift -- */

describe('drift detection', () => {
  it('reports nothing when the two agree', () => {
    const b = applyMoves(emptyBalances(), [
      { itemId: 'i-1', delta: 5, locationId: LOC, reason: 'OPENING', at: '', ref: null },
    ]);
    expect(balanceDrift(b, b)).toEqual([]);
  });

  it('names the item and the gap when stock has drifted', () => {
    const stored = applyMoves(emptyBalances(), [
      { itemId: 'i-1', delta: 5, locationId: LOC, reason: 'OPENING', at: '', ref: null },
    ]);
    const ledger = applyMoves(emptyBalances(), [
      { itemId: 'i-1', delta: 3, locationId: LOC, reason: 'OPENING', at: '', ref: null },
    ]);
    expect(balanceDrift(stored, ledger)).toEqual(['stock i-1 at loc1: stored 5, ledger says 3']);
  });

  it('names the customer when a khata balance has drifted', () => {
    const entry = (amountPaise: string) => ({
      id: 'k1', partyId: 'p-1', direction: 'DEBIT' as const,
      amountPaise, note: '', eventTime: '', refInvoiceNo: null,
    });
    const drift = balanceDrift(
      applyKhata(emptyBalances(), [entry('500')]),
      applyKhata(emptyBalances(), [entry('300')]),
    );
    expect(drift).toEqual(['khata p-1: stored 500, ledger says 300']);
  });

  it('notices a balance that exists on one side only', () => {
    const b = applyMoves(emptyBalances(), [
      { itemId: 'i-9', delta: 2, locationId: LOC, reason: 'OPENING', at: '', ref: null },
    ]);
    expect(balanceDrift(b, emptyBalances())).toHaveLength(1);
    expect(balanceDrift(emptyBalances(), b)).toHaveLength(1);
  });
});

describe('forgetItem', () => {
  it('removes one item everywhere and leaves the rest alone', () => {
    const b = applyMoves(emptyBalances(), [
      { itemId: 'i-1', delta: 5, locationId: 'loc1', reason: 'OPENING', at: '', ref: null },
      { itemId: 'i-1', delta: 3, locationId: 'loc2', reason: 'OPENING', at: '', ref: null },
      { itemId: 'i-2', delta: 7, locationId: 'loc1', reason: 'OPENING', at: '', ref: null },
    ]);
    const after = forgetItem(b, 'i-1');
    expect(Object.keys(after.stock)).toEqual([stockKey('loc1', 'i-2')]);
  });
});

/* ------------------------------------------------------------- migration -- */

describe('migrating a v9 document', () => {
  it('produces balances that match its own ledger', () => {
    // A v9 shop is exactly today's shape with no `balances` key.
    const v10 = adjustStock(upsertItem(bareShop(), item('i-1'), 25, LOC), LOC, 'i-1', -5, '');
    const { balances: _dropped, ...rest } = v10;
    const v9 = { ...rest, version: 9 };

    const adopted = adoptDocument(v9);
    expect(adopted).not.toBeNull();
    expect(adopted!.version).toBe(10);
    expect(stockOf(adopted!, LOC, 'i-1')).toBe(20);
    expectNoDrift(adopted!);
  });

  it('gives the same numbers the v9 build displayed', () => {
    // v9 summed the ledger on every read. That sum is the number the owner saw,
    // so it is the number the migrated document must hold.
    const v10 = importItems(bareShop(), [
      { item: item('i-1'), openingQty: 40 },
      { item: item('i-2'), openingQty: 15 },
    ], LOC);
    const { balances: _dropped, ...rest } = v10;
    const adopted = adoptDocument({ ...rest, version: 9 })!;

    for (const id of ['i-1', 'i-2']) {
      const asV9Would = v10.stock
        .filter((m) => m.itemId === id && m.locationId === LOC)
        .reduce((n, m) => n + m.delta, 0);
      expect(stockOf(adopted, LOC, id)).toBe(asV9Would);
    }
  });
});

describe('adoptDocument is the one door', () => {
  it('returns a current, consistent document unchanged', () => {
    const s = emptyState();
    expect(adoptDocument(s)).toBe(s);
  });

  it('repairs a document whose balances have drifted from its ledger', () => {
    // What a tab left open on an older build would write during a deploy:
    // the movement is in the ledger, the balance never heard about it.
    const good = upsertItem(bareShop(), item('i-1'), 30, LOC);
    const drifted: AppState = {
      ...good,
      stock: [...good.stock, {
        itemId: 'i-1', delta: -4, locationId: LOC, reason: 'ADJUSTMENT',
        at: new Date().toISOString(), ref: null,
      }],
    };
    expect(balanceDrift(drifted.balances, replayBalances(drifted))).toHaveLength(1);

    const healed = adoptDocument(drifted)!;
    expect(stockOf(healed, LOC, 'i-1')).toBe(26);
    expectNoDrift(healed);
  });

  it('trusts the ledger, not the stored figure, when they disagree', () => {
    const good = upsertItem(bareShop(), item('i-1'), 10, LOC);
    // A balance claiming stock the ledger never recorded is a lie, and loses.
    const lying: AppState = {
      ...good,
      balances: { ...good.balances, stock: { ...good.balances.stock, [stockKey(LOC, 'i-1')]: 9999 } },
    };
    expect(stockOf(adoptDocument(lying)!, LOC, 'i-1')).toBe(10);
  });

  it('refuses things that are not shops', () => {
    for (const junk of [null, undefined, 42, 'shop', [], {}, { version: 'nine' }]) {
      expect(adoptDocument(junk)).toBeNull();
    }
  });

  it('refuses a document from a NEWER build rather than stripping it', () => {
    // A tab left open across a rolled-back deploy. Migrating downwards would
    // silently drop whatever the newer build added.
    expect(adoptDocument({ ...emptyState(), version: 99 })).toBeNull();
  });
});

/* ------------------------------------------------------------ the fuzzer -- */

describe('after any sequence of operations, the books replay to the same numbers', () => {
  /** Deterministic, so a failure can be reproduced from the seed it prints. */
  function rng(seed: number): () => number {
    let x = seed >>> 0;
    return () => {
      x ^= x << 13; x >>>= 0;
      x ^= x >> 17;
      x ^= x << 5; x >>>= 0;
      return x / 0x100000000;
    };
  }

  it.each([1, 2, 3, 7, 11, 42, 1337, 90210])('holds for seed %i', (seed) => {
    const rand = rng(seed);
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
    const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));

    let s = bareShop();
    s = {
      ...s,
      stockLocations: [
        ...s.stockLocations,
        { id: 'loc2', name: 'Godown', address: '' } as (typeof s.stockLocations)[number],
      ],
      parties: ['p-1', 'p-2', 'p-3'].map((id) => ({
        id, name: id, phone: '', isWholesale: false, address: '', note: '',
      })),
    };

    const itemIds: string[] = [];
    const locs = [LOC, 'loc2'];

    for (let step = 0; step < 120; step += 1) {
      const roll = rand();

      if (roll < 0.18 || itemIds.length === 0) {
        const id = `i-${itemIds.length}`;
        itemIds.push(id);
        s = upsertItem(s, item(id), int(0, 60), pick(locs));
      } else if (roll < 0.32) {
        const rows = Array.from({ length: int(1, 4) }, () => {
          const id = `i-${itemIds.length}`;
          itemIds.push(id);
          return { item: item(id), openingQty: int(0, 30) };
        });
        s = importItems(s, rows, pick(locs));
      } else if (roll < 0.58) {
        s = adjustStock(s, pick(locs), pick(itemIds), int(-20, 20), 'fuzz');
      } else if (roll < 0.72) {
        const from = pick(locs);
        const to = from === LOC ? 'loc2' : LOC;
        const id = pick(itemIds);
        const have = stockOf(s, from, id);
        if (have > 0) {
          s = transferStock(s, { itemId: id, qty: int(1, have), fromLocationId: from, toLocationId: to, note: '' });
        }
      } else if (roll < 0.9) {
        s = addKhataPayment(s, pick(['p-1', 'p-2', 'p-3']), paise(BigInt(int(-5000, 5000))));
      } else {
        // Deletes are the only shrinking operation, and the only one whose
        // balance cannot be folded forward.
        const id = pick(itemIds);
        s = deleteItem(s, id);
        if (!s.items.some((i) => i.id === id)) {
          const at = itemIds.indexOf(id);
          if (at >= 0) itemIds.splice(at, 1);
        }
      }

      const drift = balanceDrift(s.balances, replayBalances(s));
      expect(drift, `seed ${seed}, step ${step}`).toEqual([]);
    }

    // And the shop must have actually done something.
    expect(s.stock.length).toBeGreaterThan(10);
  });
});

describe('commitSale', () => {
  it('deducts what it sold and posts the credit, both in step', () => {
    let s = upsertItem(bareShop(), item('i-1', { retailPaise: '10000', costPaise: '6000' }), 50, LOC);
    s = { ...s, parties: [{ id: 'p-1', name: 'Ram', phone: '', isWholesale: false, address: '', note: '' }] };

    const entries = [{ lineId: 'l-1', item: toPriced(s.items[0]!), qty: 3 }];
    const bill = computeBill(entries, 'INCLUSIVE', NO_DISCOUNT, false, true);

    const { state: after, invoice } = commitSale(s, {
      bill,
      mode: 'INCLUSIVE',
      partyId: 'p-1',
      tenders: [{ method: 'CREDIT', amount: bill.totals.total }],
      staffId: 's1',
      staffName: 'Test',
    });

    // Three sold off a shelf of fifty.
    expect(stockOf(after, LOC, 'i-1')).toBe(47);
    // And the whole bill is owed, because it went on credit.
    expect(balanceOf(after, 'p-1')).toBe(BigInt(invoice.totalPaise));
    expectNoDrift(after);
  });

  it('a cash sale moves stock and owes nothing', () => {
    let s = upsertItem(bareShop(), item('i-1', { retailPaise: '10000' }), 50, LOC);
    s = { ...s, parties: [{ id: 'p-1', name: 'Ram', phone: '', isWholesale: false, address: '', note: '' }] };

    const entries = [{ lineId: 'l-1', item: toPriced(s.items[0]!), qty: 2 }];
    const bill = computeBill(entries, 'INCLUSIVE', NO_DISCOUNT, false, true);
    const { state: after } = commitSale(s, {
      bill, mode: 'INCLUSIVE', partyId: 'p-1',
      tenders: [{ method: 'CASH', amount: bill.totals.total }],
      staffId: 's1', staffName: 'Test',
    });

    expect(stockOf(after, LOC, 'i-1')).toBe(48);
    expect(balanceOf(after, 'p-1')).toBe(0n);
    expectNoDrift(after);
  });
});
