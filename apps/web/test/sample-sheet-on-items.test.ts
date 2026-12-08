/**
 * The sheet, offered where the items are.
 *
 * It was only inside the import panel, which is a problem of order: somebody
 * with four hundred items to load has to know the panel exists before they can
 * find the file they were supposed to have filled in.
 *
 * Which file depends on what the shop has. A shop with items wants ITS items —
 * to fix a column of prices, or hand the list to a second store. A shop with
 * none wants the blank one, because exporting an empty catalogue is a file with
 * nothing in it.
 */
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { paise } from '@myshop/domain';

const sampled: string[][] = [];
const exported: { rows: { item: { sku: string }; stock: number }[]; channels: string[] }[] = [];
vi.mock('../src/lib/sampleSheet', () => ({
  downloadSampleItems: (channels: readonly string[]) => { sampled.push([...channels]); return Promise.resolve(); },
  downloadItemsSheet: (rows: never[], channels: readonly string[]) => {
    exported.push({ rows: rows as never, channels: [...channels] });
    return Promise.resolve();
  },
  downloadColumnGuide: () => Promise.resolve(),
}));

import { Manage } from '../src/screens/Manage';
import {
  newOrgState, saveLists, sellableOf, stockOf, toPriced, upsertItem,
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

const item: StoredItem = {
  id: 'atta', sku: 'ATTA', unit: 'PCS', barcode: '', name: 'Atta 5kg', hsn: '1101', category: 'Grocery',
  rateBp: 500, costPaise: '6000', retailPaise: '30000', wholesalePaise: null, wholesaleMinQty: null,
  askAtBilling: false, active: true, imageKey: null,
};

const empty = (): AppState => newOrgState('Sharma General Store');
const stocked = (): AppState => {
  const s = empty();
  return upsertItem(s, item, 40, s.stockLocations[0]!.id);
};
/** A shop that prices per marketplace: the sample has to grow those columns. */
const onMarketplaces = (): AppState => {
  const s = stocked();
  return saveLists(s, { ...s.settings.lists, channels: ['Meesho', 'Amazon'] });
};

function harness(seed: () => AppState) {
  return function Harness() {
    const [state, setState] = useState(seed);
    const loc = state.stockLocations[0]!.id;
    const app = {
      state, can: () => true, lists: state.settings.lists, locationId: loc,
      catalogue: state.items.map(toPriced), parties: state.parties, invoices: state.invoices,
      stores: state.stores, allStores: state.stores, store: state.stores[0]!,
      locations: state.stockLocations,
      staff: { id: 'u', name: 'Owner', role: 'OWNER' },
      serverStaff: [], plans: [], plan: null,
      sharingLocation: () => state.stores, labelUsage: () => 0,
      itemUsage: () => ({ billedLines: 0, stockMoves: 0 }),
      stockOf: (id: string) => stockOf(state, loc, id),
      sellable: (id: string) => sellableOf(state, loc, id),
      balanceOf: () => paise(0n),
      saveItem: () => {}, saveLists: () => {}, updateSettings: () => {},
      importItems: () => {}, listItemsHere: () => {},
      setState,
    } as unknown as App;
    return createElement(Manage as never, { app });
  };
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  sampled.length = 0;
  exported.length = 0;
  screenWidth(1280);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const text = () => host.textContent ?? '';
const button = (label: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
const click = (el: Element) => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
const open = (seed: () => AppState) => act(() => { root.render(createElement(harness(seed))); });

describe('the sheet on the item list', () => {
  it('hands a stocked shop its own items, with what is on the shelf', () => {
    open(stocked);
    const download = button('Items sheet');
    expect(download).not.toBeUndefined();
    click(download!);
    expect(exported).toHaveLength(1);
    expect(exported[0]!.rows.map((r) => r.item.sku)).toEqual(['ATTA']);
    expect(exported[0]!.rows[0]!.stock).toBe(40);
    // The blank one is not what this shop asked for.
    expect(sampled).toHaveLength(0);
  });

  it('asks for the columns this shop actually needs', () => {
    // A shop selling on marketplaces gets a cost and a price column per
    // platform; handing it the plain file would be handing it the wrong one.
    open(onMarketplaces);
    click(button('Items sheet')!);
    expect(exported[0]!.channels).toEqual(['Meesho', 'Amazon']);
  });

  it('offers the blank sheet instead when there is nothing to export', () => {
    open(empty);
    expect(button('Items sheet')).toBeUndefined();
    click(button('Sample sheet')!);
    expect(sampled).toHaveLength(1);
    expect(exported).toHaveLength(0);
  });

  it('leads with the sample on an empty catalogue', () => {
    open(empty);
    expect(text()).toContain('No items yet');
    const first = button('Download the sample');
    expect(first).not.toBeUndefined();
    click(first!);
    expect(sampled).toHaveLength(1);
  });

  it('gets the empty panel out of the way once the shop has items', () => {
    open(stocked);
    expect(text()).not.toContain('No items yet');
    expect(button('Download the sample')).toBeUndefined();
  });

  it('is on the phone too, where the buttons take their own line', () => {
    screenWidth(375);
    open(empty);
    expect(button('Sample sheet')).not.toBeUndefined();
    expect(button('Download the sample')).not.toBeUndefined();
  });
});
