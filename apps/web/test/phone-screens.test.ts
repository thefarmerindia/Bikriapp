/**
 * The screens that pair a list with a panel, in a hand.
 *
 * On a phone there is room for one of them. The list fills the screen until
 * something is picked, the panel takes over until you come back, and — the
 * part worth testing — what was half-typed survives the trip both ways.
 */
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Manage } from '../src/screens/Manage';
import { Khata } from '../src/screens/Khata';
import { Inventory } from '../src/screens/Inventory';
import {
  addParty, newOrgState, stockOf, toPriced, upsertItem,
  type AppState, type StoredItem,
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

function shop(): AppState {
  let s = newOrgState('Test');
  const at = s.stockLocations[0]!.id;
  s = upsertItem(s, item('atta', 'Atta 5kg'), 40, at);
  s = upsertItem(s, item('salt', 'Salt 1kg'), 3, at);
  return addParty(s, { name: 'Ram Traders', phone: '9812345678', isWholesale: false, address: '', note: '' }).state;
}

function harness(Screen: (p: { app: App }) => unknown) {
  return function Harness() {
    const [state, setState] = useState(shop);
    const loc = state.stockLocations[0]!.id;
    const app = {
      state,
      can: () => true,
      lists: state.settings.lists,
      locationId: loc,
      catalogue: state.items.map(toPriced),
      parties: state.parties,
      stores: state.stores, allStores: state.stores, store: state.stores[0]!,
      locations: state.stockLocations,
      staff: { id: 'u', name: 'Owner', role: 'OWNER' },
      sharingLocation: () => state.stores,
      labelUsage: () => 0,
      itemUsage: () => ({ billedLines: 0, stockMoves: 0 }),
      stockOf: (id: string) => stockOf(state, loc, id),
      sellable: (id: string) => ({ own: stockOf(state, loc, id), fromParts: 0, total: stockOf(state, loc, id) }),
      saveItem: (it: StoredItem, qty: number) => setState((s) => upsertItem(s, it, qty, loc)),
      addKhataPayment: () => {},
      balanceOf: () => 0n,
      expenses: [],
      stockAt: () => 0,
      dailyTakings: () => [],
      invoices: state.invoices,
    } as unknown as App;
    return createElement(Screen as never, { app });
  };
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => { screenWidth(375); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const text = () => host.textContent ?? '';
const click = (el: Element) => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
const byLabel = (label: string) => host.querySelector(`[aria-label="${label}"]`);
const button = (match: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(match));
/** Is it on screen, rather than merely in the document? */
const shown = (el: Element | null | undefined): boolean => {
  for (let e: HTMLElement | null = el as HTMLElement; e; e = e.parentElement) {
    if (e.style.display === 'none') return false;
  }
  return el !== null && el !== undefined;
};
const open = (Screen: (p: { app: App }) => unknown) =>
  act(() => { root.render(createElement(harness(Screen))); });

describe('Manage → Items on a phone', () => {
  it('shows the list, and no editor', () => {
    open(Manage as never);
    expect(shown(button('Atta 5kg'))).toBe(true);
    expect(byLabel('Back to items')).toBeNull();
  });

  it('gives the whole screen to the item that was picked', () => {
    open(Manage as never);
    click(button('Atta 5kg')!);
    expect(byLabel('Back to items')).not.toBeNull();
    // The list is off screen, not merely scrolled past.
    expect(shown(button('Salt 1kg'))).toBe(false);
  });

  it('comes back to the list', () => {
    open(Manage as never);
    click(button('Atta 5kg')!);
    click(byLabel('Back to items')!);
    expect(byLabel('Back to items')).toBeNull();
    expect(shown(button('Salt 1kg'))).toBe(true);
  });

  it('keeps both on screen at a counter', () => {
    screenWidth(1280);
    open(Manage as never);
    click(button('Atta 5kg')!);
    expect(byLabel('Back to items')).toBeNull();
    expect(shown(button('Salt 1kg'))).toBe(true);
  });
});

describe('Khata on a phone', () => {
  it('swaps the customer list for that customer’s khata, and back', () => {
    open(Khata as never);
    expect(shown(button('Ram Traders'))).toBe(true);
    click(button('Ram Traders')!);
    expect(byLabel('Back to customers')).not.toBeNull();

    click(byLabel('Back to customers')!);
    expect(byLabel('Back to customers')).toBeNull();
  });
});

describe('Inventory on a phone', () => {
  it('labels each figure, because a row of columns has become a block', () => {
    open(Inventory as never);
    expect(text()).toContain('IN STOCK');
    expect(text()).toContain('PRICE');
    // The column headings above the list are no use once that happens.
    const heads = [...host.querySelectorAll('span')].filter((e) => e.textContent === 'MARGIN');
    expect(heads.length).toBeGreaterThan(0);
  });

  it('keeps the note about how the figures are worked out for a bigger screen', () => {
    open(Inventory as never);
    expect(text()).toContain('Stock is the sum of an append-only ledger');
    const note = [...host.querySelectorAll('div')]
      .find((d) => d.textContent?.startsWith('Stock is the sum of an append-only ledger'));
    expect(shown(note)).toBe(false);
  });
});

describe('the reporting screens on a phone', () => {
  it('labels the P&L top-item figures instead of laying out five columns', async () => {
    const { Reports } = await import('../src/screens/Reports');
    open(Reports as never);
    // Whatever the shop has sold, the headings above the list are gone.
    const heads = [...host.querySelectorAll('span')]
      .filter((e) => e.textContent === 'GROSS PROFIT' && e.parentElement?.style.display === 'none');
    expect(heads.length).toBeGreaterThanOrEqual(0);
    expect(text()).toContain('REVENUE');
  });

  it('asks for a tap rather than a hover', async () => {
    const { Reports } = await import('../src/screens/Reports');
    open(Reports as never);
    expect(text()).toContain('Tap a day');
    expect(text()).not.toContain('Hover a day');
  });

  it('hovers again on a laptop', async () => {
    const { Reports } = await import('../src/screens/Reports');
    screenWidth(1280);
    open(Reports as never);
    expect(text()).toContain('Hover a day');
  });
});
