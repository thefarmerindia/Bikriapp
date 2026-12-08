/**
 * The five rearrangements, checked where they matter.
 *
 * Each one exists because something was unreadable on a phone: a table you had
 * to swipe, figures that wrapped into two half-rows, a customer list with no
 * way to search it, a wall of action chips mid-scroll, and two rows of chrome
 * over a grid that had none left.
 */
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { basisPoints, type BillDiscount } from '@myshop/domain';
import { Sales } from '../src/screens/Sales';
import { Khata } from '../src/screens/Khata';
import { Money } from '../src/screens/Money';
import { Dashboard } from '../src/screens/Dashboard';
import { Reports } from '../src/screens/Reports';
import { Manage } from '../src/screens/Manage';
import { ProductGrid } from '../src/components/ProductGrid';
import { startTracking } from '../src/state/money';
import {
  addParty, commitSale, computeBill, newOrgState, sellableOf, stockOf, toPriced, upsertItem,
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

const item = (id: string, name: string, cat: string): StoredItem => ({
  id, sku: id.toUpperCase(), unit: 'PCS', barcode: '', name, hsn: '1101', category: cat,
  rateBp: 500, costPaise: '6000', retailPaise: '30000', wholesalePaise: null, wholesaleMinQty: null,
  askAtBilling: false, active: true, imageKey: null,
});

const NONE: BillDiscount = { kind: 'PERCENT', bp: basisPoints(0) };

function shop(opts: { money?: boolean } = {}): AppState {
  let s = newOrgState('Test');
  const at = s.stockLocations[0]!.id;
  s = upsertItem(s, item('atta', 'Atta 5kg', 'Grocery'), 40, at);
  s = upsertItem(s, item('soap', 'Lifebuoy Soap', 'Personal care'), 40, at);
  ['Ram Traders', 'Sunita Devi', 'Mohan Kirana'].forEach((n, i) => {
    s = addParty(s, { name: n, phone: `98120000${i}0`, isWholesale: false, address: '', note: '' }).state;
  });
  const bill = computeBill([{ lineId: 'x', qty: 2, item: toPriced(s.items[0]!) }], 'INCLUSIVE', NONE, false, true);
  s = commitSale(s, {
    bill, mode: 'INCLUSIVE', partyId: null,
    tenders: [{ method: 'CASH', amount: bill.totals.total }], staffId: 'u', staffName: 'Ramesh',
  }).state;
  if (opts.money === true) {
    const started = startTracking(s, { cashPaise: 500000n, bankPaise: 200000n, staffId: 'u', staffName: 'Ramesh' });
    if ('state' in started && started.state !== undefined) s = started.state;
  }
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
      staff: { id: 'u', name: 'Owner', role: 'OWNER' },
      sharingLocation: () => state.stores, labelUsage: () => 0,
      itemUsage: () => ({ billedLines: 0, stockMoves: 0 }),
      stockOf: (id: string) => stockOf(state, loc, id),
      sellable: (id: string) => sellableOf(state, loc, id),
      balanceOf: () => 0n,
      stockAt: () => 0, dailyTakings: () => [],
      add: () => {}, search: () => state.items.map(toPriced),
      addKhataPayment: () => {},
      saveLists: () => {},
      updateSettings: () => {},
      renameLabel: () => {},
      saveItem: () => {},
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
const byLabel = (label: string) => host.querySelector(`[aria-label="${label}"]`);
const click = (el: Element) => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
const set = (el: HTMLInputElement | HTMLSelectElement, value: string) => {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
};
const open = (Screen: (p: { app: App }) => unknown, seed: () => AppState = shop) =>
  act(() => { root.render(createElement(harness(Screen, seed))); });

describe('1 · the sale list', () => {
  it('is blocks on a phone, not a table to swipe', () => {
    open(Sales as never);
    expect(host.querySelector('table.sale-table')).toBeNull();
    // What a shopkeeper checks on a phone, both on screen at once.
    expect(text()).toContain('P&L');
    expect(text()).toContain('SHR');
  });

  it('is still a table on a laptop', () => {
    screenWidth(1280);
    open(Sales as never);
    expect(host.querySelector('table.sale-table')).not.toBeNull();
  });
});

describe('2 · inventory figures, and finding a customer', () => {
  it('keeps a customer list searchable by name and by phone', () => {
    open(Khata as never);
    const box = byLabel('Find a customer') as HTMLInputElement;
    expect(box).not.toBeNull();

    set(box, 'sunita');
    expect(text()).toContain('Sunita Devi');
    expect(text()).not.toContain('Mohan Kirana');

    set(box, '9812000010');
    expect(text()).toContain('Sunita Devi');
    expect(text()).not.toContain('Ram Traders');
  });

  it('says so when no customer matches', () => {
    open(Khata as never);
    set(byLabel('Find a customer') as HTMLInputElement, 'zzz');
    expect(text()).toContain('No customer matches');
  });
});

describe('3 · one pinned bar', () => {
  it('gives Money a single sticky bar with the purchase on it', () => {
    open(Money as never, () => shop({ money: true }));
    const sticky = [...host.querySelectorAll('div')].filter((d) => d.style.position === 'sticky');
    expect(sticky).toHaveLength(1);
    expect(sticky[0]!.textContent).toContain('Stock purchase');
    expect(byLabel('Other money movements')).not.toBeNull();
  });

  it('keeps the seven chips on a laptop instead', () => {
    screenWidth(1280);
    open(Money as never, () => shop({ money: true }));
    const sticky = [...host.querySelectorAll('div')].filter((d) => d.style.position === 'sticky');
    expect(sticky).toHaveLength(0);
    expect(text()).toContain('Owner put in');
  });
});

describe('4 · one row of chrome over the till', () => {
  it('folds the categories into the search row', () => {
    open(ProductGrid as never);
    const picker = byLabel('Category') as HTMLSelectElement;
    expect(picker).not.toBeNull();
    expect([...picker.options].map((o) => o.textContent)).toContain('Personal care');

    set(picker, 'Personal care');
    expect(text()).toContain('Lifebuoy Soap');
    expect(text()).not.toContain('Atta 5kg');
  });

  it('is chips again on a laptop', () => {
    screenWidth(1280);
    open(ProductGrid as never);
    expect(byLabel('Category')).toBeNull();
    expect([...host.querySelectorAll('button')].some((b) => b.textContent === 'Personal care')).toBe(true);
  });
});

describe('5 · the dashboard, trimmed', () => {
  it('shows four figures a store, not seven', () => {
    open(Dashboard as never);
    const row = [...host.querySelectorAll('div')].find((d) => d.textContent?.startsWith('BILLS'));
    expect(row).not.toBeUndefined();
    // The labels are the leaf spans: a figure is a label over a value.
    const labels = [...row!.querySelectorAll('span')]
      .filter((e) => e.children.length === 0)
      .map((e) => e.textContent ?? '')
      .filter((t) => /^[A-Z ]+$/.test(t));
    expect(labels).toEqual(['BILLS', 'REVENUE', 'NET', 'MARGIN']);
  });

  it('writes the split out instead of drawing a donut', () => {
    open(Dashboard as never);
    expect(host.querySelector('svg circle')).toBeNull();
    expect(text()).toContain('Where the revenue comes from');
  });

  it('draws the donuts again on a laptop', () => {
    screenWidth(1280);
    open(Dashboard as never);
    expect(host.querySelector('svg circle')).not.toBeNull();
  });
});

describe('a customer id', () => {
  it('is unique even for two added in the same millisecond', () => {
    let s = newOrgState('Test');
    const ids = new Set<string>();
    for (let i = 0; i < 50; i += 1) {
      const made = addParty(s, { name: `Customer ${i}`, phone: '', isWholesale: false, address: '', note: '' });
      s = made.state;
      ids.add(made.party.id);
    }
    // A khata balance is keyed by this id: two customers sharing one would
    // read one person's udhar against another's name.
    expect(ids.size).toBe(50);
  });
});

describe('6 · profit and loss', () => {
  /**
   * The innermost box whose text starts with this, which is the card itself
   * rather than one of the containers it happens to sit first inside.
   */
  const cardFor = (heading: string) =>
    [...host.querySelectorAll('div')].filter((d) => d.textContent?.startsWith(heading)).at(-1)!;

  it('stacks the chart and the statement instead of squeezing both', () => {
    open(Reports as never);
    // The row that holds the chart and the statement side by side on a laptop.
    const row = [...host.querySelectorAll('div')]
      .filter((d) => (d.textContent ?? '').includes('Revenue a day') && (d.textContent ?? '').includes('Statement'))
      .at(-1)!;
    expect(row.style.flexDirection).toBe('column');
  });

  it('keeps them side by side on a laptop', () => {
    screenWidth(1280);
    open(Reports as never);
    const row = [...host.querySelectorAll('div')]
      .filter((d) => (d.textContent ?? '').includes('Revenue a day') && (d.textContent ?? '').includes('Statement'))
      .at(-1)!;
    expect(row.style.flexDirection).toBe('row');
  });

  it('puts the four headline figures two to a row', () => {
    open(Reports as never);
    const tile = cardFor('REVENUE');
    expect(tile.style.flexBasis).toBe('calc(50% - 4px)');
  });

  it('names a top-item figure in full rather than cutting the word', () => {
    open(Reports as never);
    // The headline tile still says GROSS PROFIT — it has a row to itself. The
    // figure inside an item block does not, and "GROSS PR…" is not a word.
    const onScreen = (el: Element): boolean => {
      for (let e: HTMLElement | null = el as HTMLElement; e; e = e.parentElement) {
        if (e.style.display === 'none') return false;
      }
      return true;
    };
    const labels = [...host.querySelectorAll('span')]
      .filter((e) => e.children.length === 0 && onScreen(e))
      .map((e) => e.textContent ?? '');
    expect(labels).toContain('GROSS');
    // The headline tile keeps the full words — it has a row to itself. The
    // table heading that also said it is off screen, with its table.
    expect(labels.filter((t) => t === 'GROSS PROFIT')).toHaveLength(1);
  });
});

describe('7 · the sale screen\u2019s export controls', () => {
  const button = (match: string) =>
    [...host.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes(match));
  /** On screen, rather than merely in the document. */
  const shown = (el: Element | null | undefined): boolean => {
    for (let e: HTMLElement | null = el as HTMLElement; e; e = e.parentElement) {
      if (e.style.display === 'none') return false;
    }
    return el !== null && el !== undefined;
  };

  it('is two buttons on a phone, not five rows of chrome', () => {
    open(Sales as never);
    expect(byLabel('Dates and export')).not.toBeNull();
    expect(button('Import sales')).not.toBeUndefined();
    // The presets and the dates are in the markup but off screen until asked for.
    expect(shown(byLabel('From date'))).toBe(false);
  });

  it('opens the dates, the row mode and the download together', () => {
    open(Sales as never);
    click(byLabel('Dates and export')!);
    expect(shown(byLabel('From date'))).toBe(true);
    expect(shown(byLabel('To date'))).toBe(true);
    expect(button('One row per item')).not.toBeUndefined();
    expect(button('Download CSV')).not.toBeUndefined();

    click(button('Close')!);
    // Closed again, and the dates are back off screen.
    expect(shown(byLabel('From date'))).toBe(false);
  });

  it('keeps them all on the card at a counter', () => {
    screenWidth(1280);
    open(Sales as never);
    expect(byLabel('Dates and export')).toBeNull();
    expect(byLabel('From date')).not.toBeNull();
    expect(button('Import from e-commerce')).not.toBeUndefined();
  });
});

describe('8 · the lists a shop keeps', () => {
  const openLists = () => {
    open(Manage as never);
    click([...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Lists')!);
  };
  const shownText = () => {
    const onScreen = (el: Element): boolean => {
      for (let e: HTMLElement | null = el as HTMLElement; e; e = e.parentElement) {
        if (e.style.display === 'none') return false;
      }
      return true;
    };
    return [...host.querySelectorAll('span, div')]
      .filter((e) => e.children.length === 0 && onScreen(e))
      .map((e) => e.textContent ?? '')
      .join(' | ');
  };

  it('shows one list at a time on a phone, and switches between them', () => {
    openLists();
    // Categories first: its entries are on screen, the units are not.
    expect(shownText()).toContain('Grocery');
    expect(shownText()).not.toContain('KG');

    click([...host.querySelectorAll('button')].find((b) => b.textContent === 'Units')!);
    expect(shownText()).toContain('KG');
    expect(shownText()).not.toContain('Grocery');
  });

  it('shows all three side by side at a counter', () => {
    screenWidth(1280);
    openLists();
    expect(shownText()).toContain('Grocery');
    expect(shownText()).toContain('KG');
  });
});

describe('9 · shop settings', () => {
  it('stacks the form and the receipt preview on a phone', () => {
    open(Manage as never);
    click([...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Shop settings')!);
    const row = [...host.querySelectorAll('div')]
      .filter((d) => (d.textContent ?? '').includes('Shop details') && (d.textContent ?? '').includes('Receipt preview'))
      .at(-1)!;
    expect(row.style.flexDirection).toBe('column');
  });

  it('keeps them side by side at a counter', () => {
    screenWidth(1280);
    open(Manage as never);
    click([...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Shop settings')!);
    const row = [...host.querySelectorAll('div')]
      .filter((d) => (d.textContent ?? '').includes('Shop details') && (d.textContent ?? '').includes('Receipt preview'))
      .at(-1)!;
    expect(row.style.flexDirection).toBe('row');
  });
});

describe('10 · made compact where it was in the way', () => {
  const onScreen = (el: Element | null | undefined): boolean => {
    for (let e: HTMLElement | null = el as HTMLElement; e; e = e.parentElement) {
      if (e.style.display === 'none') return false;
    }
    return el !== null && el !== undefined;
  };

  it('has no scanner badge, on a phone or at a counter', () => {
    // It announced a capability rather than offering an action, and said it
    // whether or not a scanner was plugged in. Scanning itself is unchanged.
    open(ProductGrid as never);
    expect(text()).not.toContain('Scanner ready');

    screenWidth(1280);
    open(ProductGrid as never);
    expect(text()).not.toContain('Scanner ready');
  });

  it('drops the cost column from the item list on a phone, and cuts a long name cleanly', () => {
    open(Manage as never);
    const row = [...host.querySelectorAll('button')].find((b) => b.className.includes('stack-block'))!;
    expect(row.style.gridTemplateColumns).toBe('1fr 44px 74px');
    const name = row.querySelector('span')!;
    expect(name.style.textOverflow).toBe('ellipsis');
    expect(name.style.whiteSpace).toBe('nowrap');
  });

  it('keeps the cost column at a counter', () => {
    screenWidth(1280);
    open(Manage as never);
    const row = [...host.querySelectorAll('button')].find((b) => b.className.includes('stack-block'))!;
    expect(row.style.gridTemplateColumns).toBe('1fr 80px 90px 90px');
  });

  /** The box the fields sit in — the parent of the "Shop details" heading. */
  const settingsBody = () => {
    const heading = [...host.querySelectorAll('span')].find((e) => e.textContent === 'Shop details')!;
    return heading.parentElement as HTMLElement;
  };
  const openSettings = () => {
    open(Manage as never);
    click([...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Shop settings')!);
  };

  it('lets the shop settings form grow instead of scrolling inside itself', () => {
    openSettings();
    // A form that scrolls inside a page that also scrolls is a letterbox.
    expect(settingsBody().style.overflowY).not.toBe('auto');
    expect((settingsBody().parentElement as HTMLElement).style.overflow).not.toBe('hidden');
  });

  it('keeps the counter form pinned with its own scroll', () => {
    screenWidth(1280);
    openSettings();
    expect(settingsBody().style.overflowY).toBe('auto');
    expect((settingsBody().parentElement as HTMLElement).style.overflow).toBe('hidden');
  });
});
