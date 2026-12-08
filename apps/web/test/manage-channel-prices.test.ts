/**
 * Per-marketplace figures in Manage → Items, driven through the real screen.
 *
 * The rows only exist for a store that sells online, they save on their own
 * (they are a different record from the item), and what is half-typed for one
 * product must never follow you to the next one.
 */
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Manage } from '../src/screens/Manage';
import {
  channelPriceOf, newOrgState, setChannelPrice, upsertItem,
  type AppState, type StoredItem,
} from '../src/state/store';
import type { App } from '../src/state/useApp';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const item = (id: string, sku: string, name: string): StoredItem => ({
  id, sku, unit: 'PCS', barcode: '', name, hsn: '', category: 'Garden', rateBp: 500,
  costPaise: '20000', retailPaise: '30000', wholesalePaise: null, wholesaleMinQty: null,
  askAtBilling: false, active: true, imageKey: null,
});

function shop(): AppState {
  let s = newOrgState('TheFarmer');
  const loc = s.stockLocations[0]!.id;
  s = upsertItem(s, item('a', 'TF-GTK-009', 'Garden tool set'), 5, loc);
  s = upsertItem(s, item('b', 'TF-HFS-001', 'Sunflower seeds'), 5, loc);
  return s;
}

/** The last state the screen produced, so a test can read what was saved. */
let latest: AppState = shop();

function harnessFor(ecommerce: boolean) {
  return function Harness() {
    const [state, setState] = useState(shop);
    latest = state;
    const app = {
      state,
      can: () => true,
      lists: state.settings.lists,
      locationId: state.stockLocations[0]!.id,
      stockOf: () => 5,
      stores: state.stores,
      allStores: state.stores,
      store: { ...state.stores[0]!, ecommerce },
      locations: state.stockLocations,
      staff: { id: 'u', name: 'Owner', role: 'OWNER' },
      sharingLocation: () => state.stores,
      labelUsage: () => 0,
      itemUsage: () => ({ billedLines: 0, stockMoves: 0 }),
      setChannelPrice: (p: Parameters<typeof setChannelPrice>[1]) =>
        setState((s) => setChannelPrice(s, p)),
      saveItem: (it: StoredItem, qty: number) =>
        setState((s) => upsertItem(s, it, qty, s.stockLocations[0]!.id)),
    } as unknown as App;
    return createElement(Manage, { app });
  };
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const text = () => host.textContent ?? '';
const click = (el: Element) => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
const field = (label: string) => host.querySelector(`[aria-label="${label}"]`) as HTMLInputElement | null;
const button = (match: string) =>
  [...host.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes(match));

function type(el: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
// React hears onBlur through the bubbling `focusout`, not the native `blur`.
const blur = (el: HTMLInputElement) => act(() => { el.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });

const openItems = (ecommerce: boolean) => {
  act(() => { root.render(createElement(harnessFor(ecommerce))); });
  const tab = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Items');
  if (tab) click(tab);
};
const openItem = (name: string) => {
  click([...host.querySelectorAll('button')].find((b) => b.textContent?.includes(name))!);
};

describe('marketplace figures on an item', () => {
  it('are not offered at a store that does not sell online', () => {
    openItems(false);
    openItem('Garden tool set');
    expect(text()).not.toContain('ON EACH MARKETPLACE');
    expect(field('Meesho cost')).toBeNull();
  });

  it('are offered once the store is marked as selling on marketplaces', () => {
    openItems(true);
    openItem('Garden tool set');
    expect(text()).toContain('ON EACH MARKETPLACE');
    for (const c of ['Meesho', 'Amazon', 'Flipkart']) expect(field(`${c} cost`)).not.toBeNull();
  });

  it('save on leaving the field, without saving the item', () => {
    openItems(true);
    openItem('Garden tool set');
    const cost = field('Meesho cost')!;
    type(cost, '240');
    blur(cost);
    expect(channelPriceOf(latest, 'Meesho', 'a')?.costPaise).toBe('24000');
    // The item itself is untouched: its own cost is still the shop's.
    expect(latest.items.find((i) => i.id === 'a')!.costPaise).toBe('20000');
  });

  it('show the shop’s own figure as the placeholder while a platform has none', () => {
    openItems(true);
    openItem('Garden tool set');
    expect(field('Amazon cost')!.placeholder).toBe('200.00');
    expect(field('Amazon price')!.placeholder).toBe('300.00');
    expect(field('Amazon cost')!.value).toBe('');
  });

  it('clear back to the shop’s figure when the field is emptied', () => {
    openItems(true);
    openItem('Garden tool set');
    const cost = field('Meesho cost')!;
    type(cost, '240');
    blur(cost);
    type(cost, '');
    blur(cost);
    expect(channelPriceOf(latest, 'Meesho', 'a')).toBeNull();
  });

  it('do not follow you from one product to the next', () => {
    openItems(true);
    openItem('Garden tool set');
    type(field('Meesho cost')!, '240');
    // Leave without blurring the field — closing the panel is a blur in a browser,
    // but the half-typed figure must not reappear on another item either way.
    click([...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Cancel')!);
    openItem('Sunflower seeds');
    expect(field('Meesho cost')!.value).toBe('');
  });
});

describe('a category the shop’s list has never heard of', () => {
  it('stays on the item instead of being refiled by the dropdown', () => {
    openItems(true);
    openItem('Garden tool set');
    // The first select on the screen is the list's category filter; the
    // second is the one in the editor.
    const category = host.querySelectorAll('select')[1] as HTMLSelectElement;
    // "Garden" is on the item, not in Manage → Lists.
    expect(category.value).toBe('Garden');
    expect([...category.options].map((o) => o.value)).toContain('Garden');
  });
});

describe('typing an amount into an item', () => {
  const openEditor = () => { openItems(true); openItem('Garden tool set'); };
  const costBox = () => [...host.querySelectorAll('input')]
    .find((i) => (i.closest('label')?.textContent ?? '').startsWith('Cost'))!;

  it('takes paise — a cost of 60.05, not 60.00', () => {
    openEditor();
    const box = costBox();
    type(box, '60.05');
    expect(box.value).toBe('60.05');
    expect(latest.items.find((i) => i.id === 'a')).toBeDefined();
    click(button('Save item')!);
    expect(latest.items.find((i) => i.id === 'a')!.costPaise).toBe('6005');
  });

  it('lets a number be typed a digit at a time without fighting back', () => {
    openEditor();
    const box = costBox();
    // What a person actually does: 1 … 2 … . … 5 … 0
    for (const text of ['1', '12', '12.', '12.5', '12.50']) type(box, text);
    expect(box.value).toBe('12.50');
    click(button('Save item')!);
    expect(latest.items.find((i) => i.id === 'a')!.costPaise).toBe('1250');
  });

  it('keeps the last good amount while a figure is half typed', () => {
    openEditor();
    const box = costBox();
    type(box, '75');
    type(box, '75.');
    // "75." is not an amount, and must not reset the item to zero.
    click(button('Save item')!);
    expect(latest.items.find((i) => i.id === 'a')!.costPaise).toBe('7500');
  });

  it('tidies to two places once the typing stops', () => {
    openEditor();
    const box = costBox();
    type(box, '9.5');
    blur(box);
    expect(box.value).toBe('9.50');
  });
});
