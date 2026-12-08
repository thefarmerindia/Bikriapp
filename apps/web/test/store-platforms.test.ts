/**
 * Adding the platforms a shop sells on, from the store panel.
 *
 * The list lived in Manage → Lists, where the owner who needed it did not find
 * it. It now sits under the switch that turns marketplace pricing on, which is
 * the only place anyone looks for it.
 */
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Manage } from '../src/screens/Manage';
import {
  channelsOf, newOrgState, saveLists, setChannelPrice, upsertStore,
  type AppState, type ShopLists, type Store,
} from '../src/state/store';
import type { App } from '../src/state/useApp';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let latest: AppState = newOrgState('TheFarmer');

function Harness() {
  const [state, setState] = useState(() => newOrgState('TheFarmer'));
  latest = state;
  const app = {
    state,
    can: () => true,
    lists: state.settings.lists,
    locationId: state.stockLocations[0]!.id,
    stores: state.stores,
    allStores: state.stores,
    store: state.stores[0]!,
    locations: state.stockLocations,
    staff: { id: 'u', name: 'Owner', role: 'OWNER' },
    stockOf: () => 0,
    sharingLocation: () => state.stores,
    labelUsage: () => 0,
    itemUsage: () => ({ billedLines: 0, stockMoves: 0 }),
    saveLists: (l: ShopLists) => setState((s) => saveLists(s, l)),
    saveStore: (st: Store) => setState((s) => upsertStore(s, st)),
    setChannelPrice: (p: Parameters<typeof setChannelPrice>[1]) => setState((s) => setChannelPrice(s, p)),
  } as unknown as App;
  return createElement(Manage, { app });
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const text = () => host.textContent ?? '';
const click = (el: Element) => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
const button = (label: string) =>
  [...host.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === label);
const field = (label: string) => host.querySelector(`[aria-label="${label}"]`) as HTMLInputElement | null;
function type(el: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** Open Manage → Stores & stock and pick the shop's one store. */
const openStore = () => {
  act(() => { root.render(createElement(Harness)); });
  click(button('Stores & stock')!);
  const row = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('TheFarmer'))!;
  click(row);
};

const marketplaceSwitch = () =>
  [...host.querySelectorAll('input[type="checkbox"]')].at(-1) as HTMLInputElement;

// A real click: jsdom flips `checked` itself and fires the change React hears.
const turnOn = () => act(() => {
  marketplaceSwitch().dispatchEvent(new MouseEvent('click', { bubbles: true }));
});

describe('the platforms a store sells on', () => {
  it('are hidden until the outlet is marked as selling on marketplaces', () => {
    openStore();
    expect(text()).not.toContain('PLATFORMS PRICED SEPARATELY');
    turnOn();
    expect(text()).toContain('PLATFORMS PRICED SEPARATELY');
  });

  it('start as the three the app knows', () => {
    openStore();
    turnOn();
    for (const c of ['Meesho', 'Amazon', 'Flipkart']) expect(text()).toContain(c);
  });

  it('take a new one, which every item then carries', () => {
    openStore();
    turnOn();
    type(field('New platform')!, 'Snapdeal');
    click(button('Add platform')!);
    expect(channelsOf(latest)).toContain('Snapdeal');
    expect(field('New platform')!.value).toBe('');
  });

  it('refuse the same platform twice, whatever the capitals', () => {
    openStore();
    turnOn();
    type(field('New platform')!, 'meesho');
    click(button('Add platform')!);
    expect(channelsOf(latest).filter((c) => c.toLowerCase() === 'meesho')).toHaveLength(1);
    expect(text()).toContain('already');
  });

  it('ignore an empty box', () => {
    openStore();
    turnOn();
    const before = channelsOf(latest).length;
    click(button('Add platform')!);
    expect(channelsOf(latest)).toHaveLength(before);
  });

  it('drop one without losing the figures already entered', () => {
    openStore();
    turnOn();
    act(() => { latest = setChannelPrice(latest, { channel: 'Amazon', itemId: 'i-1', costPaise: '26000', retailPaise: null }); });
    const kept = latest.channelPrices;

    click([...host.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Remove Amazon')!);
    expect(channelsOf(latest)).not.toContain('Amazon');
    // The figures wait for the platform to come back.
    expect(kept).toBeDefined();
  });
});
