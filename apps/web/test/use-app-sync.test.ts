/**
 * The app hook's sync glue, run for real against a fake cloud.
 *
 * The merge (merge.test.ts) and the sync engine (sync.test.ts) are tested on
 * their own; this checks what only the hook does — adopting a merge without
 * mistaking it for an edit, registering and confirming the device letter
 * before billing, merging on a refused save, pulling while open, and merging
 * on reconnect instead of stopping at "conflict".
 */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { basisPoints, type BillDiscount } from '@myshop/domain';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  commitSale, computeBill, newOrgState, registerDevice, saveState, saveSyncMeta, toPriced, upsertItem,
  type AppState, type StoredItem,
} from '../src/state/store';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const clone = <T,>(x: T): T => (x === null || x === undefined ? x : JSON.parse(JSON.stringify(x)) as T);

const cloud = {
  doc: null as AppState | null, rev: 'empty', n: 0, puts: 0, stashes: [] as AppState[],
  /** While set, saves wait for it — so a test can look at the app mid-save. */
  hold: null as Promise<void> | null,
  reset() { this.doc = null; this.rev = 'empty'; this.n = 0; this.puts = 0; this.stashes = []; this.hold = null; },
  write(doc: AppState) { this.doc = clone(doc); this.rev = `r${(this.n += 1)}`; },
};

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  const plan = { planId: 'unlimited', label: 'Unlimited', dailyBillLimit: null, usedToday: 0, remaining: null } as never;
  return {
    ...real,
    api: {
      ...real.api,
      getState: async () => ({ state: clone(cloud.doc), rev: cloud.rev, plan }),
      putState: async (doc: AppState, rev: string) => {
        if (cloud.hold !== null) await cloud.hold;
        if (rev !== cloud.rev) throw new real.ApiError('Changed on another device.', 409, { rev: cloud.rev, state: clone(cloud.doc) });
        cloud.write(doc); cloud.puts += 1;
        return { ok: true, savedAt: new Date().toISOString(), rev: cloud.rev, plan };
      },
      getRev: async () => ({ rev: cloud.rev }),
      stash: async (doc: AppState) => { cloud.stashes.push(clone(doc)); return { ok: true, key: 'stash' }; },
    },
  };
});

const { useApp } = await import('../src/state/useApp');

const NONE: BillDiscount = { kind: 'PERCENT', bp: basisPoints(0) };
const ORG = '11111111-2222-3333-4444-555555555555';
const identity = {
  userId: 'u-1', orgId: ORG, shopName: 'Test Shop', name: 'Owner', email: 'o@example.com',
  role: 'OWNER', permissions: [], storeIds: null, planId: 'unlimited',
};
const atta: StoredItem = {
  id: 'atta', sku: 'ATT', unit: 'PCS', barcode: '', name: 'Atta', hsn: '', category: 'Grocery', rateBp: 500,
  costPaise: '20000', retailPaise: '30000', wholesalePaise: null, wholesaleMinQty: null,
  askAtBilling: false, active: true, imageKey: null,
};

function cloudShop(): AppState {
  const s = newOrgState('Test Shop');
  return upsertItem(s, atta, 100, s.stockLocations[0]!.id);
}

/** A bill another device took, on its own letter, written straight to the cloud. */
function otherDeviceBills(doc: AppState): AppState {
  const reg = registerDevice(doc, { deviceId: 'd-other', storeId: doc.currentStoreId, label: 'phone', at: new Date().toISOString() });
  if ('error' in reg) throw new Error(reg.error);
  const bill = computeBill([{ lineId: 'x', item: toPriced(reg.state.items[0]!), qty: 2 }], 'INCLUSIVE', NONE, false, true);
  return commitSale(reg.state, {
    bill, mode: 'INCLUSIVE', partyId: null, tenders: [{ method: 'CASH', amount: bill.totals.total }],
    staffId: 'u-2', staffName: 'Phone', deviceId: 'd-other',
  }).state;
}

let app: ReturnType<typeof useApp>;
function Probe() { app = useApp(identity); return null; }

let root: Root; let host: HTMLDivElement;
async function mount() {
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
  await act(async () => { root.render(createElement(Probe)); });
}
async function settle(ms: number) {
  await act(async () => { await new Promise((r) => setTimeout(r, ms)); });
}
async function until(check: () => boolean, label: string, timeout = 6000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeout) throw new Error(`timed out waiting for: ${label}`);
    await settle(50);
  }
}
async function sellOne() {
  await act(async () => { app.add(toPriced(app.state.items.find((i) => i.id === 'atta')!)); });
  let invoiceNo: string | null = null;
  await act(async () => { invoiceNo = app.takePayment([{ method: 'CASH', amount: app.bill.totals.total }])?.invoiceNo ?? null; });
  return invoiceNo as string | null;
}

beforeEach(() => { localStorage.clear(); cloud.reset(); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

describe('the app hook, syncing', () => {
  it('reads the shop, registers its letter, and bills only once the cloud confirms it', async () => {
    cloud.write(cloudShop());
    // Hold the registration's upload, so the app can be seen before the cloud confirms.
    let release: () => void = () => {};
    cloud.hold = new Promise<void>((r) => { release = r; });
    await mount();
    await until(() => app.state.items.length === 1, 'shop read from the cloud');
    await until(() => (app.state.devices?.length ?? 0) === 1, 'letter registered on this device');
    // Registered on the device, not yet confirmed by the cloud: billing must refuse.
    expect(app.deviceReady).toBe(false);
    expect(await sellOne()).toBeNull();
    cloud.hold = null;
    release();
    await until(() => app.deviceReady, 'device letter confirmed by the cloud');
    expect(cloud.doc!.devices!.map((d) => d.letter)).toEqual(['A']);
    const no = await sellOne();
    expect(no).toMatch(/^SHR1A\/\d{4}\/00001$/);
    await until(() => (cloud.doc?.invoices.length ?? 0) === 1, 'bill saved to the cloud');
  }, 15000);

  it('merges and keeps both bills when another device saved first', async () => {
    cloud.write(cloudShop());
    await mount();
    await until(() => app.deviceReady, 'device ready');
    // Another device bills and saves before this one does.
    cloud.write(otherDeviceBills(cloud.doc!));
    const mine = await sellOne();
    expect(mine).toMatch(/^SHR1A\//);
    await until(() => (cloud.doc?.invoices.length ?? 0) === 2, 'both bills in the cloud');
    expect(cloud.doc!.invoices.map((i) => i.invoiceNo).sort()).toEqual([mine, expect.stringMatching(/^SHR1B\//)].sort());
    expect(cloud.stashes.length).toBeGreaterThanOrEqual(1);
    expect(app.state.invoices).toHaveLength(2);
    expect(app.sync).not.toBe('conflict');
  }, 15000);

  it('pulls in another device’s bill while open, uploading nothing', async () => {
    cloud.write(cloudShop());
    await mount();
    await until(() => app.deviceReady, 'device ready');
    await settle(900);
    const putsBefore = cloud.puts;
    cloud.write(otherDeviceBills(cloud.doc!));
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await until(() => app.state.invoices.length === 1, 'other device’s bill pulled in');
    await settle(900);
    expect(cloud.puts).toBe(putsBefore);
  }, 15000);

  it('merges on reconnect when both sides changed, instead of stopping at a conflict', async () => {
    // This device billed while away, on a letter the cloud already confirmed…
    const reg = registerDevice(cloudShop(), { deviceId: 'd-local', storeId: 'st1', label: 'counter', at: '2026-09-13T08:00:00.000Z' });
    if ('error' in reg) throw new Error(reg.error);
    cloud.write(reg.state);
    const baseRev = cloud.rev;
    localStorage.setItem('myshop.device', 'd-local');
    const bill = computeBill([{ lineId: 'l', item: toPriced(reg.state.items[0]!), qty: 1 }], 'INCLUSIVE', NONE, false, true);
    const offline = commitSale(reg.state, {
      bill, mode: 'INCLUSIVE', partyId: null, tenders: [{ method: 'CASH', amount: bill.totals.total }],
      staffId: 'u-1', staffName: 'Owner', deviceId: 'd-local',
    }).state;
    saveState(offline, ORG);
    saveSyncMeta(ORG, { rev: baseRev, dirty: true, updatedAt: '' });
    // …while another device billed and saved.
    cloud.write(otherDeviceBills(cloud.doc!));

    await mount();
    await until(() => (cloud.doc?.invoices.length ?? 0) === 2, 'both offline and cloud bills saved');
    expect(app.state.invoices).toHaveLength(2);
    expect(app.sync).not.toBe('conflict');
    expect(cloud.stashes.length).toBeGreaterThanOrEqual(1);
  }, 15000);
});
