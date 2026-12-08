/**
 * Finding one item in Manage → Items.
 *
 * A shop with three hundred products cannot scroll for the one it wants, so
 * the list takes a search and a category. Driven through the real screen.
 */
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Manage } from '../src/screens/Manage';
import { newOrgState, upsertItem, type AppState, type StoredItem } from '../src/state/store';
import type { App } from '../src/state/useApp';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const item = (id: string, sku: string, name: string, category: string, barcode = ''): StoredItem => ({
  id, sku, unit: 'PCS', barcode, name, hsn: '', category, rateBp: 500,
  costPaise: '10000', retailPaise: '30000', wholesalePaise: null, wholesaleMinQty: null,
  askAtBilling: false, active: true, imageKey: null,
});

function shop(): AppState {
  let s = newOrgState('TheFarmer');
  const loc = s.stockLocations[0]!.id;
  s = upsertItem(s, item('a', 'TF-GTK-009', 'Garden tool set of 5', 'Garden'), 5, loc);
  s = upsertItem(s, item('b', 'TF-GTK-066', 'Hand cultivator', 'Garden', '8901234567890'), 5, loc);
  s = upsertItem(s, item('c', 'TF-HFS-001', 'Sunflower seeds', 'Seeds'), 5, loc);
  return s;
}

function Harness() {
  const [state] = useState(shop);
  const app = {
    state,
    can: () => true,
    lists: state.settings.lists,
    locationId: state.stockLocations[0]!.id,
    stockOf: () => 5,
    stores: state.stores,
    allStores: state.stores,
    locations: state.stockLocations,
    staff: { id: 'u', name: 'Owner', role: 'OWNER' },
    sharingLocation: () => state.stores,
    labelUsage: () => 0,
  } as unknown as App;
  return createElement(Manage, { app });
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const text = () => host.textContent ?? '';
const click = (el: Element) => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
const field = (label: string) => host.querySelector(`[aria-label="${label}"]`) as HTMLInputElement | HTMLSelectElement;
function set(el: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}

const openItems = () => {
  act(() => { root.render(createElement(Harness)); });
  const tab = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Items');
  if (tab) click(tab);
};

describe('searching the item list', () => {
  it('shows everything to begin with', () => {
    openItems();
    expect(text()).toContain('3 items');
    expect(text()).toContain('Sunflower seeds');
  });

  it('finds an item by part of its name', () => {
    openItems();
    set(field('Search items'), 'cultiv');
    expect(text()).toContain('1 of 3 items');
    expect(text()).toContain('Hand cultivator');
    expect(text()).not.toContain('Sunflower seeds');
  });

  it('finds an item by SKU, in any case', () => {
    openItems();
    set(field('Search items'), 'tf-hfs');
    expect(text()).toContain('Sunflower seeds');
    expect(text()).not.toContain('Garden tool set');
  });

  it('finds an item by barcode', () => {
    openItems();
    set(field('Search items'), '8901234567890');
    expect(text()).toContain('1 of 3 items');
    expect(text()).toContain('Hand cultivator');
  });

  it('filters by category, and combines with the search', () => {
    openItems();
    set(field('Category'), 'Garden');
    expect(text()).toContain('2 of 3 items');
    set(field('Search items'), 'set');
    expect(text()).toContain('1 of 3 items');
    expect(text()).toContain('Garden tool set of 5');
  });

  it('says so when nothing matches, and clears back to the whole list', () => {
    openItems();
    set(field('Search items'), 'zzzz');
    expect(text()).toContain('Nothing matches');
    click([...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Clear')!);
    expect(text()).toContain('3 items');
    expect(text()).toContain('Sunflower seeds');
  });
});
