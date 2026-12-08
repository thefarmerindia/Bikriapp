import { basisPoints, paise, type BillDiscount } from '@myshop/domain';
import { describe, expect, it } from 'vitest';
import { balanceDrift, replayBalances } from '../src/state/balances';
import { stable } from '../src/state/merge';
import {
  addKhataPayment, commitSale, computeBill, deviceSeries, newOrgState, registerDevice, toPriced,
  stockOf, upsertItem, type AppState, type StoredItem,
} from '../src/state/store';
import { Conflict, pullMerging, saveMerging, StillChanging, type SyncIO } from '../src/state/sync';

const NONE: BillDiscount = { kind: 'PERCENT', bp: basisPoints(0) };
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** Nothing at all in it — mirrors the server's isPristine refusal. */
const pristine = (d: AppState | null) => d !== null
  && d.items.length === 0 && d.invoices.length === 0 && d.parties.length === 0 && d.khata.length === 0 && d.stock.length === 0;

/** A server that behaves like apps/api: stale saves and blank-over-data are refused. */
class FakeCloud {
  doc: AppState | null = null;
  rev = 'empty';
  stashes: AppState[] = [];
  private n = 0;
  /** Optional: another device saving just before each of our puts lands. */
  meddle: (() => void) | null = null;

  io(): SyncIO {
    return {
      put: async (doc, rev) => {
        this.meddle?.();
        if (rev !== this.rev) throw new Conflict(this.rev, clone(this.doc));
        if (this.rev !== 'empty' && pristine(doc) && !pristine(this.doc)) throw new Conflict(this.rev, clone(this.doc));
        this.doc = clone(doc);
        this.rev = `r${(this.n += 1)}`;
        return { rev: this.rev };
      },
      get: async () => ({ rev: this.rev, state: clone(this.doc) }),
      rev: async () => this.rev,
      stash: async (d) => { this.stashes.push(clone(d)); },
    };
  }
}

const item = (id: string): StoredItem => ({
  id, sku: id.toUpperCase(), unit: 'PCS', barcode: '', name: `Item ${id}`, hsn: '', category: 'Grocery',
  rateBp: 500, costPaise: '1000', retailPaise: '2000', wholesalePaise: null, wholesaleMinQty: null,
  askAtBilling: false, active: true, imageKey: null,
});

function shop(): AppState {
  let s = newOrgState('Test');
  for (const id of ['a', 'b']) s = upsertItem(s, item(id), 100, s.stockLocations[0]!.id);
  return { ...s, parties: [{ id: 'p-1', name: 'Ram', phone: '', isWholesale: false, address: '', note: '' }] };
}

function bill(s: AppState, itemId: string, deviceId?: string): AppState {
  const b = computeBill([{ lineId: 'l', item: toPriced(s.items.find((i) => i.id === itemId)!), qty: 1 }], 'INCLUSIVE', NONE, false, true);
  return commitSale(s, {
    bill: b, mode: 'INCLUSIVE', partyId: null, tenders: [{ method: 'CASH', amount: b.totals.total }],
    staffId: 'u', staffName: 'U', ...(deviceId !== undefined ? { deviceId } : {}),
  }).state;
}

/** A shop already saved to the cloud, and each device holding that same copy. */
async function started(devices: number): Promise<{ cloud: FakeCloud; base: AppState; rev: string }> {
  const cloud = new FakeCloud();
  const saved = await saveMerging(cloud.io(), shop(), 'empty');
  return { cloud, base: saved.state, rev: saved.rev };
}

describe('saving', () => {
  it('uploads when nobody else has saved', async () => {
    const { cloud, base, rev } = await started(1);
    const out = await saveMerging(cloud.io(), bill(base, 'a'), rev);
    expect(out.uploaded).toBe(true);
    expect(cloud.doc!.invoices).toHaveLength(1);
  });

  it('merges instead of discarding when another till saved first', async () => {
    const { cloud, base, rev } = await started(2);
    const tillA = bill(base, 'a');
    const tillB = bill(base, 'b');
    await saveMerging(cloud.io(), tillA, rev);
    const out = await saveMerging(cloud.io(), tillB, rev);
    expect(out.uploaded).toBe(true);
    expect(cloud.doc!.invoices).toHaveLength(2);
  });

  it('keeps this device’s copy on the server before merging it', async () => {
    const { cloud, base, rev } = await started(2);
    await saveMerging(cloud.io(), bill(base, 'a'), rev);
    const tillB = bill(base, 'b');
    await saveMerging(cloud.io(), tillB, rev);
    expect(cloud.stashes).toHaveLength(1);
    expect(stable(cloud.stashes[0])).toBe(stable(tillB));
  });

  it('uploads nothing when the cloud already holds everything this device has', async () => {
    const { cloud, base, rev } = await started(2);
    const tillA = bill(base, 'a');
    await saveMerging(cloud.io(), tillA, rev);
    const out = await saveMerging(cloud.io(), base, rev);
    expect(out.uploaded).toBe(false);
    expect(out.state.invoices).toHaveLength(1);
  });

  it('keeps every bill when three tills save over the same revision', async () => {
    const { cloud, base, rev } = await started(3);
    for (const id of ['a', 'b', 'a']) await saveMerging(cloud.io(), bill(base, id), rev);
    expect(cloud.doc!.invoices).toHaveLength(3);
  });

  it('survives the blank-cache bug: a pristine device cannot empty a shop', async () => {
    // What emptied TheFarmer: a device whose cache went blank saves over data.
    const { cloud, base, rev } = await started(2);
    await saveMerging(cloud.io(), bill(bill(base, 'a'), 'b'), rev);
    const blank = newOrgState('Test');
    const out = await saveMerging(cloud.io(), blank, rev);
    expect(cloud.doc!.invoices).toHaveLength(2);
    expect(cloud.doc!.items).toHaveLength(2);
    expect(out.state.items).toHaveLength(2);
  });

  it('gives up without losing anything when the shop changes on every attempt', async () => {
    const { cloud, base, rev } = await started(2);
    let other = base;
    cloud.meddle = () => { other = addKhataPayment(other, 'p-1', paise(1n)); cloud.doc = clone(other); cloud.rev = `m${other.khata.length}`; };
    const mine = bill(base, 'a');
    await expect(saveMerging(cloud.io(), mine, rev, 3)).rejects.toBeInstanceOf(StillChanging);
    // The device's work was stashed, and it was never taken off the device.
    expect(cloud.stashes.some((s) => s.invoices.length === 1)).toBe(true);
  });
});

describe('a cloud copy written by the older build (v9, no stored balances)', () => {
  it('is migrated before merging, and the merged balances match the ledgers', async () => {
    const { cloud, base, rev } = await started(2);
    const tillA = bill(base, 'a');
    // What the live v9 build saves: the same shop without `balances`.
    const { balances: _dropped, ...v9 } = clone(tillA);
    cloud.doc = { ...v9, version: 9 } as unknown as AppState;
    cloud.rev = 'v9';
    const out = await saveMerging(cloud.io(), bill(base, 'b'), rev);
    expect(out.state.version).toBe(10);
    expect(out.state.invoices).toHaveLength(2);
    expect(balanceDrift(out.state.balances, replayBalances(out.state))).toEqual([]);
    expect(stockOf(out.state, base.stockLocations[0]!.id, 'a')).toBe(99);
  });
});

describe('pulling', () => {
  it('does nothing when the cloud has not moved', async () => {
    const { cloud, base, rev } = await started(1);
    expect(await pullMerging(cloud.io(), base, rev)).toBeNull();
  });

  it('adopts another till’s bills without uploading anything', async () => {
    const { cloud, base, rev } = await started(2);
    await saveMerging(cloud.io(), bill(base, 'a'), rev);
    const before = cloud.rev;
    const out = await pullMerging(cloud.io(), base, rev);
    expect(out!.uploaded).toBe(false);
    expect(out!.state.invoices).toHaveLength(1);
    expect(cloud.rev).toBe(before);
  });

  it('merges in unsaved local work and uploads it', async () => {
    const { cloud, base, rev } = await started(2);
    await saveMerging(cloud.io(), bill(base, 'a'), rev);
    const out = await pullMerging(cloud.io(), bill(base, 'b'), rev);
    expect(out!.uploaded).toBe(true);
    expect(cloud.doc!.invoices).toHaveLength(2);
  });
});

describe('two devices registering at the same moment', () => {
  it('end up with different letters, and the loser re-registers before billing', async () => {
    const { cloud, base, rev } = await started(2);
    const reg = (s: AppState, id: string, at: string) => {
      const r = registerDevice(s, { deviceId: id, storeId: s.currentStoreId, label: id, at });
      if ('error' in r) throw new Error(r.error);
      return r.state;
    };
    const counter = await saveMerging(cloud.io(), reg(base, 'counter', '2026-09-13T09:00:00.000Z'), rev);
    // The phone picked A too, not having seen the counter's save.
    let phone = await saveMerging(cloud.io(), reg(base, 'phone', '2026-09-13T09:00:01.000Z'), rev);
    expect(deviceSeries(phone.state, 'counter', base.currentStoreId)?.letter).toBe('A');
    expect(deviceSeries(phone.state, 'phone', base.currentStoreId)).toBeNull();
    // Re-registering after the merge gives it the next free letter.
    phone = await saveMerging(cloud.io(), reg(phone.state, 'phone', '2026-09-13T09:00:02.000Z'), phone.rev);
    expect(deviceSeries(cloud.doc!, 'phone', base.currentStoreId)?.letter).toBe('B');
    expect(counter.uploaded).toBe(true);
  });
});

describe('many devices, random interleaving: every bill reaches the cloud', () => {
  function rng(seed: number): () => number {
    let x = seed >>> 0;
    return () => { x ^= x << 13; x >>>= 0; x ^= x >> 17; x ^= x << 5; x >>>= 0; return x / 0x100000000; };
  }

  it.each([1, 5, 11, 23, 77, 404])('holds for seed %i', async (seed) => {
    const r = rng(seed);
    const { cloud, base, rev } = await started(3);
    const devices = [0, 1, 2].map(() => ({ state: base, rev }));
    const everyBill = new Set<string>();

    for (let step = 0; step < 60; step += 1) {
      const d = devices[Math.floor(r() * devices.length)]!;
      const roll = r();
      if (roll < 0.5) {
        d.state = bill(d.state, r() < 0.5 ? 'a' : 'b');
        everyBill.add(stable(d.state.invoices[0]));
      } else if (roll < 0.8) {
        try {
          const out = await saveMerging(cloud.io(), d.state, d.rev);
          d.state = out.state; d.rev = out.rev;
        } catch (e) { if (!(e instanceof StillChanging)) throw e; }
      } else {
        const out = await pullMerging(cloud.io(), d.state, d.rev);
        if (out !== null) { d.state = out.state; d.rev = out.rev; }
      }
    }

    // Final round: everyone saves, then everyone pulls.
    for (const d of devices) { const out = await saveMerging(cloud.io(), d.state, d.rev, 10); d.state = out.state; d.rev = out.rev; }
    for (const d of devices) { const out = await pullMerging(cloud.io(), d.state, d.rev); if (out !== null) { d.state = out.state; d.rev = out.rev; } }

    const inCloud = new Set(cloud.doc!.invoices.map((i) => stable(i)));
    for (const b of everyBill) expect(inCloud.has(b), `seed ${seed}`).toBe(true);
    // And every device converged on the same bills.
    for (const d of devices) expect(new Set(d.state.invoices.map((i) => stable(i)))).toEqual(inCloud);
  });
});
