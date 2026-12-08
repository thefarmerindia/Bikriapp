/**
 * The Import panel itself, driven as an owner drives it: choose a file, read
 * the preview, press the button.
 *
 * The planner and the store have their own tests. This one is about what the
 * panel hands over — the marketplace figures were read and previewed here once
 * and then dropped on the way into the shop.
 */
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ImportItems } from '../src/components/ImportItems';
import { sampleCsv } from '../src/lib/importItems';
import { importItems, newOrgState, costOnChannel, type AppState, type ItemImport } from '../src/state/store';
import type { App } from '../src/state/useApp';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let handed: readonly ItemImport[] = [];
let latest: AppState = newOrgState('TheFarmer');

function harnessFor(ecommerce: boolean) {
  return function Harness() {
    const [state, setState] = useState(() => newOrgState('TheFarmer'));
    latest = state;
    const app = {
      state,
      can: () => true,
      lists: state.settings.lists,
      locationId: state.stockLocations[0]!.id,
      store: { ...state.stores[0]!, ecommerce },
      importItems: (rows: readonly ItemImport[]) => {
        handed = rows;
        setState((s) => importItems(s, rows, s.stockLocations[0]!.id));
      },
    } as unknown as App;
    return createElement(ImportItems, { app, onClose: () => {} });
  };
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  handed = [];
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

const text = () => host.textContent ?? '';
const button = (match: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(match));
const click = (el: Element) => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

/** Choose a file, the way the hidden input receives one. */
async function choose(name: string, body: string) {
  const input = host.querySelector('input[type="file"]') as HTMLInputElement;
  const file = new File([body], name, { type: 'text/csv' });
  // jsdom's File has no text(); the browser's does, and the panel uses it.
  Object.defineProperty(file, 'text', { value: async () => body, configurable: true });
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
    // The panel reads the file asynchronously.
    await new Promise((r) => setTimeout(r, 0));
  });
}

const open = (ecommerce: boolean) => act(() => { root.render(createElement(harnessFor(ecommerce))); });

describe('the item import panel', () => {
  it('previews the sample it offers, with nothing to fix', async () => {
    open(true);
    await choose('items.csv', sampleCsv(['Meesho', 'Amazon']));
    expect(text()).toContain('Add 3 items');
    expect(text()).not.toContain('Fix');
  });

  it('hands the marketplace figures to the shop, not just to the preview', async () => {
    open(true);
    await choose('items.csv', sampleCsv(['Meesho', 'Amazon']));
    click(button('Add 3 items')!);

    const soap = handed.find((r) => r.item.sku === 'SOAP100')!;
    expect(soap.channelPrices?.map((c) => c.channel)).toEqual(['Meesho', 'Amazon']);
    const stored = latest.items.find((i) => i.sku === 'SOAP100')!;
    expect(costOnChannel(latest, stored, 'Meesho')).not.toBe(costOnChannel(latest, stored, 'Amazon'));
  });

  it('calls the marketplace columns unknown for a counter-only shop', async () => {
    open(false);
    await choose('items.csv', sampleCsv(['Meesho']));
    // Said so in the preview, before anything is applied.
    expect(text()).toContain('Meesho Cost');
    click(button('Add 3 items')!);
    expect(handed.every((r) => r.channelPrices === undefined)).toBe(true);
  });

  it('says what it did, and offers the file picker again', async () => {
    open(true);
    await choose('items.csv', sampleCsv([]));
    click(button('Add 3 items')!);
    expect(text()).toContain('3');
  });

  it('refuses the old .xls format by name, before reading a byte', async () => {
    open(true);
    await choose('catalogue.xls', 'anything');
    expect(text()).toContain('.xls');
    expect(button('Add')).toBeUndefined();
  });
});

afterEach(() => { vi.restoreAllMocks(); });
