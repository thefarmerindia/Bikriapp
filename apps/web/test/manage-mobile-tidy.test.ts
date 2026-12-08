/**
 * What a phone screen had too much of.
 *
 * Four things were taking room they had not earned: a transfer form that held
 * two thirds of the stores screen, a staff row whose email pushed the role off
 * the card, a heading that squeezed "Add person" into two lines, and a section
 * on the tab strip nobody was going to open. One thing was missing instead —
 * the group row printed seven numbers with nothing to say what they were.
 */
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { basisPoints, paise, type BillDiscount } from '@myshop/domain';
import { Manage, RecoveredList } from '../src/screens/Manage';
import { Dashboard } from '../src/screens/Dashboard';
import { Money } from '../src/screens/Money';
import { startTracking } from '../src/state/money';
import {
  addParty, commitSale, computeBill, newOrgState, sellableOf, stockOf, toPriced,
  upsertItem, upsertLocation, upsertStore, type AppState, type Recovered, type StoredItem,
} from '../src/state/store';
import type { App } from '../src/state/useApp';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function screenWidth(px: number) {
  vi.stubGlobal('matchMedia', (query: string) => {
    const max = Number(/max-width:\s*(\d+)px/.exec(query)?.[1] ?? '0');
    return {
      matches: px <= max, media: query,
      addEventListener: () => {}, removeEventListener: () => {},
      addListener: () => {}, removeListener: () => {},
    };
  });
}

const item = (id: string, name: string): StoredItem => ({
  id, sku: id.toUpperCase(), unit: 'PCS', barcode: '', name, hsn: '1101', category: 'Grocery',
  rateBp: 500, costPaise: '6000', retailPaise: '30000', wholesalePaise: null, wholesaleMinQty: null,
  askAtBilling: false, active: true, imageKey: null,
});
const NONE: BillDiscount = { kind: 'PERCENT', bp: basisPoints(0) };

function shop(): AppState {
  let s = newOrgState('Sharma General Store');
  const at = s.stockLocations[0]!.id;
  s = upsertItem(s, item('atta', 'Atta 5kg'), 40, at);
  s = addParty(s, { name: 'Ram Traders', phone: '9812345678', isWholesale: false, address: '', note: '' }).state;
  s = upsertLocation(s, { id: 'loc-2', name: 'Back godown', active: true, updatedAt: new Date().toISOString() });
  s = upsertStore(s, { ...s.stores[0]!, id: 'st-2', name: 'Second Counter', prefix: 'SHR', deviceCode: '2' });
  const bill = computeBill([{ lineId: 'x', qty: 2, item: toPriced(s.items[0]!) }], 'INCLUSIVE', NONE, false, true);
  s = commitSale(s, {
    bill, mode: 'INCLUSIVE', partyId: null,
    tenders: [{ method: 'CASH', amount: bill.totals.total }], staffId: 'u', staffName: 'Ramesh',
  }).state;
  const started = startTracking(s, { cashPaise: 500000n, bankPaise: 200000n, staffName: 'Ramesh' });
  if ('state' in started && started.state !== undefined) s = started.state;
  return s;
}

function harness(Screen: (p: { app: App }) => unknown, seed: () => AppState) {
  return function Harness() {
    const [state, setState] = useState(seed);
    const loc = state.stockLocations[0]!.id;
    const app = {
      state, can: () => true, lists: state.settings.lists, locationId: loc,
      catalogue: state.items.map(toPriced),
      party: null, partyId: null, parties: state.parties,
      invoices: state.invoices, expenses: [],
      stores: state.stores, allStores: state.stores, store: state.stores[0]!,
      locations: state.stockLocations,
      staff: { id: 'u', name: 'Ramesh Kumar', role: 'OWNER' },
      serverStaff: [], plans: [], plan: null,
      sharingLocation: () => state.stores, labelUsage: () => 0,
      itemUsage: () => ({ billedLines: 0, stockMoves: 0 }),
      stockOf: (id: string) => stockOf(state, loc, id),
      sellable: (id: string) => sellableOf(state, loc, id),
      balanceOf: () => paise(0n),
      stockAt: () => 0, dailyTakings: () => [],
      add: () => {}, search: () => state.items.map(toPriced),
      addKhataPayment: () => {}, saveLists: () => {}, updateSettings: () => {},
      renameLabel: () => {}, saveItem: () => {}, saveStore: () => {},
      transfer: () => null, recovered: [], restoreRecovered: () => {},
      setState,
    } as unknown as App;
    return createElement(Screen as never, { app });
  };
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => { screenWidth(375); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const text = () => host.textContent ?? '';
const buttons = () => [...host.querySelectorAll('button')];
const button = (label: string) => buttons().find((b) => b.textContent?.trim() === label);
const click = (el: Element) => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
const open = (Screen: (p: { app: App }) => unknown, seed: () => AppState = shop) =>
  act(() => { root.render(createElement(harness(Screen, seed))); });

describe('the tab strip', () => {
  it('no longer carries Recovered', () => {
    open(Manage as never);
    expect(button('Recovered')).toBeUndefined();
    expect(button('Items')).not.toBeUndefined();
    expect(button('Shop settings')).not.toBeUndefined();
  });

  it('is the same six sections on a laptop', () => {
    screenWidth(1280);
    open(Manage as never);
    expect(button('Recovered')).toBeUndefined();
    expect(buttons().filter((b) => b.style.whiteSpace === 'nowrap' && b.style.boxShadow !== '').length).toBeGreaterThan(0);
  });

  it('keeps the set-aside versions themselves, and restoring them', () => {
    // Nothing was deleted with the tab: the list still renders and still restores.
    const restored: string[] = [];
    const aside: Recovered = {
      id: 'r-1', at: new Date().toISOString(), kind: 'item', recordId: 'atta',
      reason: 'another device saved a different price',
      value: { name: 'Atta 5kg', retailPaise: '29000' },
    };
    const state = { ...shop(), recovered: [aside] };
    const app = { state, restoreRecovered: (id: string) => restored.push(id) } as unknown as App;
    act(() => { root.render(createElement(RecoveredList, { app })); });
    expect(text()).toContain('Atta 5kg');
    click(button('Restore this version')!);
    expect(restored).toHaveLength(1);
  });
});

describe('Manage → Stores on a phone', () => {
  const openStores = () => { open(Manage as never); click(button('Stores & stock')!); };

  it('folds the transfer form away until it is asked for', () => {
    openStores();
    expect(text()).toContain('Move stock between locations');
    expect(host.querySelector('[aria-label="Qty"]')).toBeNull();

    click(button('Move stock between locationsOpen')!);
    expect((host.querySelector('select') as HTMLSelectElement | null)).not.toBeNull();
    expect(text()).toContain('Transfer');
  });

  it('leaves it open on a laptop, where there is room', () => {
    screenWidth(1280);
    openStores();
    expect(text()).toContain('Transfer');
    expect(text()).toContain('there is no in-transit state');
  });
});

describe('Manage → Staff on a phone', () => {
  it('gives the count its own line so the button keeps its size', () => {
    open(Manage as never);
    click(button('Staff & access')!);
    const heading = [...host.querySelectorAll('span')].find((s) => s.style.fontWeight === '600' && /people|person|Loading/.test(s.textContent ?? ''));
    expect(heading).not.toBeUndefined();
    expect(heading!.style.flexBasis).toBe('100%');
    expect(button('Add person')?.style.flexShrink).toBe('0');
  });

  it('puts them back on one line on a laptop', () => {
    screenWidth(1280);
    open(Manage as never);
    click(button('Staff & access')!);
    const heading = [...host.querySelectorAll('span')].find((s) => s.style.fontWeight === '600' && /people|person|Loading/.test(s.textContent ?? ''));
    expect(heading).not.toBeUndefined();
    expect(heading!.style.flexBasis).toBe('');
  });
});

describe('the group line on the dashboard', () => {
  const groupRow = () => [...host.querySelectorAll('div')]
    .find((d) => d.children.length > 0 && (d.children[0] as HTMLElement).textContent === 'Group');

  it('names its figures on a phone instead of printing seven bare numbers', () => {
    open(Dashboard as never);
    const row = groupRow();
    expect(row).not.toBeUndefined();
    expect(row!.textContent).toContain('BILLS');
    expect(row!.textContent).toContain('MARGIN');
    // The laptop's seven columns are gone, so the revenue is printed once.
    const revenue = (row!.textContent ?? '').split('₹571.43').length - 1;
    expect(revenue).toBe(1);
  });

  it('is the eight columns again on a laptop', () => {
    screenWidth(1280);
    open(Dashboard as never);
    const row = groupRow();
    expect(row!.textContent).not.toContain('BILLS');
    expect(row!.textContent).toContain('₹571.43');
  });
});

describe('the money plan', () => {
  const openPlan = () => { open(Money as never); click(button('Plan')!); };

  it('is a block a pot on a phone, not a table to swipe', () => {
    openPlan();
    const wide = [...host.querySelectorAll('div')].filter((d) => d.style.minWidth === '820px');
    expect(wide).toHaveLength(0);
    expect(text()).toContain('PLANNED');
    expect(text()).toContain('LEFT');
  });

  it('is the columned table on a laptop', () => {
    screenWidth(1280);
    openPlan();
    const wide = [...host.querySelectorAll('div')].filter((d) => d.style.minWidth === '820px');
    expect(wide).toHaveLength(1);
    expect(text()).toContain('DUE DAY');
  });
});
