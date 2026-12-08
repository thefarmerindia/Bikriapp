/**
 * The "Made of" box in Manage → Items, driven through the real screen.
 *
 * It must not exist at all for the shops that do not use it: most shops sell
 * what they stock, and a box asking what a packet of salt is made of is a
 * question nobody should be asked.
 */
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Manage } from '../src/screens/Manage';
import {
  assemble, newOrgState, recipeOf, saveSettings, setRecipe, stockOf, upsertItem,
  type AppState, type RecipePart, type StoredItem,
} from '../src/state/store';
import type { App } from '../src/state/useApp';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const item = (id: string, name: string): StoredItem => ({
  id, sku: id.toUpperCase(), unit: 'PCS', barcode: '', name, hsn: '', category: 'Grocery', rateBp: 500,
  costPaise: '10000', retailPaise: '30000', wholesalePaise: null, wholesaleMinQty: null,
  askAtBilling: false, active: true, imageKey: null,
});

let latest: AppState = newOrgState('Test');

function shop(mapping: boolean): AppState {
  let s = newOrgState('Test');
  const at = s.stockLocations[0]!.id;
  s = upsertItem(s, item('set', 'Gift set'), 0, at);
  s = upsertItem(s, item('jar', 'Pickle jar'), 10, at);
  s = upsertItem(s, item('lid', 'Steel lid'), 9, at);
  return saveSettings(s, { ...s.settings, productMapping: mapping });
}

function harnessFor(mapping: boolean) {
  return function Harness() {
    const [state, setState] = useState(() => shop(mapping));
    latest = state;
    const app = {
      state,
      can: () => true,
      lists: state.settings.lists,
      locationId: state.stockLocations[0]!.id,
      stockOf: (id: string) => stockOf(state, state.stockLocations[0]!.id, id),
      stores: state.stores,
      allStores: state.stores,
      store: state.stores[0]!,
      locations: state.stockLocations,
      staff: { id: 'u', name: 'Owner', role: 'OWNER' },
      sharingLocation: () => state.stores,
      labelUsage: () => 0,
      itemUsage: () => ({ billedLines: 0, stockMoves: 0 }),
      setRecipe: (itemId: string, parts: readonly RecipePart[]) =>
        setState((s) => setRecipe(s, itemId, parts)),
      // Eagerly, exactly as the real hook does it: assembling throws what it
      // cannot do, and the screen catches that. Inside a state updater the
      // throw would escape instead.
      assemble: (itemId: string, qty: number) => {
        const next = assemble(state, state.stockLocations[0]!.id, itemId, qty);
        setState(next);
      },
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
const byLabel = (label: string) => host.querySelector(`[aria-label="${label}"]`);
function choose(el: HTMLSelectElement | HTMLInputElement, value: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}

const open = (mapping: boolean) => {
  act(() => { root.render(createElement(harnessFor(mapping))); });
  const tab = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Items');
  if (tab) click(tab);
  click([...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Gift set'))!);
};

const addPart = (itemId: string, qty: string) => {
  choose(byLabel('Add a part') as HTMLSelectElement, itemId);
  choose(byLabel('How many of it') as HTMLInputElement, qty);
  click(byLabel('Add this part')!);
};

describe('saying what an item is made of', () => {
  it('is not asked at a shop that has not turned product mapping on', () => {
    open(false);
    expect(text()).not.toContain('MADE OF');
    expect(byLabel('Add a part')).toBeNull();
  });

  it('is asked once the setting is on', () => {
    open(true);
    expect(text()).toContain('MADE OF');
    expect(text()).toContain('this item sells from its own stock');
  });

  it('takes a part and how many of it', () => {
    open(true);
    addPart('jar', '1');
    addPart('lid', '2');
    expect(recipeOf(latest, 'set')!.parts).toEqual([{ itemId: 'jar', qty: 1 }, { itemId: 'lid', qty: 2 }]);
  });

  it('says what one would take, and how many the parts could make now', () => {
    open(true);
    addPart('jar', '1');
    addPart('lid', '2');
    expect(text()).toContain('1 × Pickle jar and 2 × Steel lid');
    // Ten jars, nine lids at two each → four.
    expect(text()).toContain('can make 4 more');
  });

  it('never offers the item itself as one of its own parts', () => {
    open(true);
    const options = [...(byLabel('Add a part') as HTMLSelectElement).options].map((o) => o.value);
    expect(options).not.toContain('set');
    expect(options).toContain('jar');
  });

  it('drops a part, and changes how many of one', () => {
    open(true);
    addPart('jar', '1');
    addPart('lid', '2');
    choose(byLabel('How many Steel lid') as HTMLInputElement, '3');
    expect(recipeOf(latest, 'set')!.parts.find((p) => p.itemId === 'lid')!.qty).toBe(3);

    click(byLabel('Remove Pickle jar')!);
    expect(recipeOf(latest, 'set')!.parts.map((p) => p.itemId)).toEqual(['lid']);
  });

  it('is saved as it is typed, not on saving the item', () => {
    open(true);
    addPart('jar', '2');
    // No "Save item" press anywhere in this test.
    expect(recipeOf(latest, 'set')!.parts).toEqual([{ itemId: 'jar', qty: 2 }]);
  });
});

describe('building sets ahead of time, from the item panel', () => {
  const readyToBuild = () => {
    open(true);
    addPart('jar', '1');
    addPart('lid', '2');
  };

  it('offers to build once the item is made of something', () => {
    open(true);
    expect(byLabel('How many to build')).toBeNull();
    addPart('jar', '1');
    expect(byLabel('How many to build')).not.toBeNull();
  });

  it('turns the parts into stock of the set', () => {
    readyToBuild();
    choose(byLabel('How many to build') as HTMLInputElement, '2');
    click([...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Build now'))!);

    const at = latest.stockLocations[0]!.id;
    expect(stockOf(latest, at, 'set')).toBe(2);
    expect(stockOf(latest, at, 'jar')).toBe(8);
    expect(stockOf(latest, at, 'lid')).toBe(5);
  });

  it('says so instead of building more than the parts allow', () => {
    readyToBuild();
    choose(byLabel('How many to build') as HTMLInputElement, '9');
    click([...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Build now'))!);
    expect(text()).toContain('can build 4, not 9');
    expect(stockOf(latest, latest.stockLocations[0]!.id, 'jar')).toBe(10);
  });

  it('shows what the parts cost, and offers to value the item at them', () => {
    readyToBuild();
    // Two parts at 100.00 each → 300.00 of parts against the item's own 100.00.
    expect(text()).toContain('Its parts cost');
    expect(text()).toContain('would change your stock value');
    const use = [...host.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Use '));
    expect(use).not.toBeUndefined();
    click(use!);
    // The draft changed; nothing is stored until the item is saved.
    expect((host.querySelector('[class="num"]') as HTMLInputElement | null)).not.toBeNull();
  });
});
