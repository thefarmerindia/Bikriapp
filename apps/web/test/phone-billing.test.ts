/**
 * Billing in a hand.
 *
 * The counter layout is three columns and spends 832px on two of them before
 * the products get a pixel. On a phone the products take the screen and the
 * bill lives behind a bar — so these tests are about the bill still being
 * reachable, still correct, and still one thumb away from payment.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { basisPoints, type BillDiscount } from '@myshop/domain';
import { PhoneBilling } from '../src/components/PhoneBilling';
import { TopBar } from '../src/components/TopBar';
import {
  computeBill, newOrgState, toPriced, upsertItem,
  type AppState, type CartEntry, type StoredItem,
} from '../src/state/store';
import type { App } from '../src/state/useApp';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** A window of the given width, as `useNarrow` reads one. */
function screenWidth(px: number) {
  vi.stubGlobal('matchMedia', (query: string) => {
    const max = Number(/max-width:\s*(\d+)px/.exec(query)?.[1] ?? '0');
    return {
      matches: px <= max,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
    };
  });
}

const item = (id: string, name: string, retail: string): StoredItem => ({
  id, sku: id.toUpperCase(), unit: 'PCS', barcode: '', name, hsn: '1101', category: 'Grocery',
  rateBp: 500, costPaise: '6000', retailPaise: retail, wholesalePaise: null, wholesaleMinQty: null,
  askAtBilling: false, active: true, imageKey: null,
});

function shop(): AppState {
  let s = newOrgState('Test');
  const at = s.stockLocations[0]!.id;
  s = upsertItem(s, item('atta', 'Atta 5kg', '30000'), 10, at);
  s = upsertItem(s, item('salt', 'Salt 1kg', '2800'), 10, at);
  return s;
}

const NONE: BillDiscount = { kind: 'PERCENT', bp: basisPoints(0) };
let paid = 0;

function Till() {
  const [state] = useState(shop);
  const [entries, setEntries] = useState<readonly CartEntry[]>([]);
  const bill = computeBill(entries, 'INCLUSIVE', NONE, false, true);
  const app = {
    state,
    can: () => true,
    catalogue: state.items.map(toPriced),
    party: null,
    partyId: null,
    parties: state.parties,
    bill,
    unitCount: entries.reduce((n, e) => n + e.qty, 0),
    mode: 'INCLUSIVE',
    discount: NONE,
    roundOff: true,
    plan: null,
    add: (i: { id: string }) => setEntries((e) => [...e, {
      lineId: `l${e.length}`, qty: 1, item: toPriced(state.items.find((x) => x.id === i.id)!),
    }]),
    // The real setQty drops the line at zero (useApp). A stub that kept it
    // would let this test pass over a till that had stopped working.
    setQty: (lineId: string, qty: number) =>
      setEntries((e) => (qty <= 0
        ? e.filter((x) => x.lineId !== lineId)
        : e.map((x) => (x.lineId === lineId ? { ...x, qty } : x)))),
    remove: (lineId: string) => setEntries((e) => e.filter((x) => x.lineId !== lineId)),
    search: () => state.items.map(toPriced),
    stockOf: () => 10,
    sellable: () => ({ own: 10, fromParts: 0, total: 10 }),
    setMode: () => {}, setDiscount: () => {}, setRoundOff: () => {}, setPartyId: () => {},
    createParty: () => {},
  } as unknown as App;
  return createElement(PhoneBilling, { app, onPay: () => { paid += 1; } });
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => { paid = 0; screenWidth(390); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const text = () => host.textContent ?? '';
const click = (el: Element) => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
const byLabel = (label: string) => host.querySelector(`[aria-label="${label}"]`);
const button = (match: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(match));
/** On screen, rather than merely in the document. */
const shown = (el: Element | null | undefined): boolean => {
  for (let e: HTMLElement | null = el as HTMLElement; e; e = e.parentElement) {
    if (e.style.display === 'none') return false;
  }
  return el !== null && el !== undefined;
};
const card = (name: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(name))!;
const open = () => act(() => { root.render(createElement(Till)); });

describe('the till on a phone', () => {
  it('shows the products, and a bar that says nothing is on the bill yet', () => {
    open();
    expect(text()).toContain('Atta 5kg');
    expect(text()).toContain('Add what the customer is buying');
  });

  it('will not open an empty bill', () => {
    open();
    click(byLabel('Nothing on this bill yet')!);
    expect(byLabel('Back to the items')).toBeNull();
  });

  it('counts what has been added, with the total', () => {
    open();
    click(card('Atta 5kg'));
    click(card('Salt 1kg'));
    expect(text()).toContain('2 items · 2 units');
    expect(text()).toContain('328.00');
  });

  it('opens the bill, and comes back to the items', () => {
    open();
    click(card('Atta 5kg'));
    click(byLabel('Show the bill — 1 units')!);
    expect(text()).toContain('Bill lines');

    click(byLabel('Back to the items')!);
    expect(byLabel('Back to the items')).toBeNull();
    // Still there, and still on the bill.
    expect(text()).toContain('1 item · 1 units');
  });

  it('drops a line by taking its quantity to nothing', () => {
    open();
    click(card('Atta 5kg'));
    click(byLabel('Show the bill — 1 units')!);
    // The bin is off the phone line; minus at one is what removes an item,
    // which is the only way that has to keep working.
    click(byLabel('Reduce Atta 5kg')!);
    expect(text()).toContain('Add what the customer is buying');
  });

  it('takes payment from the sheet, and closes it on the way', () => {
    open();
    click(card('Atta 5kg'));
    click(byLabel('Show the bill — 1 units')!);
    const pay = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Take payment'));
    expect(pay).not.toBeUndefined();
    click(pay!);
    expect(paid).toBe(1);
    expect(byLabel('Back to the items')).toBeNull();
  });
});

describe('the top bar on a phone', () => {
  const bar = (width: number) => {
    screenWidth(width);
    act(() => {
      root.render(createElement(TopBar, {
        online: true, sync: 'saved' as const,
        tabs: [{ id: 'BILLING', label: 'Billing' }, { id: 'MANAGE', label: 'Manage' }],
        active: 'BILLING', onSelect: () => {},
        shopName: 'Sharma General Store', line2: 'Kirana',
        stores: [], currentStoreId: 'st', onSwitchStore: () => {},
        logoKey: null, staffName: 'Ramesh Kumar', staffRole: 'OWNER', onSignOut: () => {},
      }));
    });
  };

  it('names the screen you are on, and hides the rest behind a menu', () => {
    bar(390);
    expect(text()).toContain('Billing');
    expect(text()).toContain('Sharma General Store');
    // Eight tabs will not fit a phone at a size anyone can hit.
    expect(text()).not.toContain('Manage');
    expect(byLabel('Choose a screen')).not.toBeNull();
  });

  it('opens the menu with every screen in it, and picks one', () => {
    const picked: string[] = [];
    screenWidth(390);
    act(() => {
      root.render(createElement(TopBar, {
        online: true, sync: 'saved' as const,
        tabs: [{ id: 'BILLING', label: 'Billing' }, { id: 'MANAGE', label: 'Manage' }],
        active: 'BILLING', onSelect: (id: string) => picked.push(id),
        shopName: 'Sharma General Store', line2: 'Kirana',
        stores: [], currentStoreId: 'st', onSwitchStore: () => {},
        logoKey: null, staffName: 'Ramesh Kumar', staffRole: 'OWNER', onSignOut: () => {},
      }));
    });
    click(byLabel('Choose a screen')!);
    expect(text()).toContain('Manage');
    click([...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Manage')!);
    expect(picked).toEqual(['MANAGE']);
    // And it closes itself on the way.
    expect(text()).not.toContain('Manage');
  });

  it('takes the cloud chip and the sign-out button off the bar', () => {
    bar(390);
    expect(text()).not.toContain('Saved to cloud');
    expect(shown(byLabel('Sign out'))).toBe(false);
    // The laptop's name-and-role block is still in the markup, off screen.
    const whoami = [...host.querySelectorAll('span')].find((e) => e.textContent === 'Ramesh Kumar');
    expect(shown(whoami)).toBe(false);
  });

  it('keeps all of it behind the shop mark — including whether it is saved', () => {
    bar(390);
    click(byLabel('Shop, store and sign out')!);
    expect(text()).toContain('Sharma General Store');
    expect(text()).toContain('Ramesh Kumar · OWNER');
    // The one thing a till must always be able to tell you.
    expect(text()).toContain('Saved to cloud');
    expect(button('Sign out')).not.toBeUndefined();
  });

  it('signs out from there', () => {
    let out = 0;
    screenWidth(390);
    act(() => {
      root.render(createElement(TopBar, {
        online: true, sync: 'saved' as const,
        tabs: [{ id: 'BILLING', label: 'Billing' }],
        active: 'BILLING', onSelect: () => {},
        shopName: 'Sharma General Store', line2: 'Kirana',
        stores: [], currentStoreId: 'st', onSwitchStore: () => {},
        logoKey: null, staffName: 'Ramesh Kumar', staffRole: 'OWNER',
        onSignOut: () => { out += 1; },
      }));
    });
    click(byLabel('Shop, store and sign out')!);
    click(button('Sign out')!);
    expect(out).toBe(1);
  });

  it('switches store from there, when there is more than one', () => {
    const picked: string[] = [];
    screenWidth(390);
    act(() => {
      root.render(createElement(TopBar, {
        online: false, sync: 'offline' as const,
        tabs: [{ id: 'BILLING', label: 'Billing' }],
        active: 'BILLING', onSelect: () => {},
        shopName: 'Sharma General Store', line2: 'Kirana',
        stores: [
          { id: 'a', name: 'Main counter', line2: '', sharesWith: 1 },
          { id: 'b', name: 'Second counter', line2: '', sharesWith: 1 },
        ],
        currentStoreId: 'a', onSwitchStore: (id: string) => picked.push(id),
        logoKey: null, staffName: 'Ramesh Kumar', staffRole: 'OWNER', onSignOut: () => {},
      }));
    });
    click(byLabel('Shop, store and sign out')!);
    // And the state of the cloud is in there too, in words.
    expect(text()).toContain('Offline · will upload');
    click(button('Second counter')!);
    expect(picked).toEqual(['b']);
  });

  it('says all of it again on a laptop, with the tabs back in a row', () => {
    bar(1280);
    expect(text()).toContain('Manage');
    expect(byLabel('Choose a screen')).toBeNull();
    expect(text()).toContain('Saved to cloud');
    expect(text()).toContain('Ramesh Kumar');
    expect(text()).toContain('Kirana');
  });
});

describe('how tall the app thinks the screen is', () => {
  it('asks for the viewport as it actually is, with a fallback', () => {
    // `100vh` on a phone is the height with the browser's URL bar COLLAPSED.
    // Nothing scrolls at page level, so with `100vh` alone the bottom strip of
    // the layout — on billing, the bar carrying the bill — sits behind the
    // browser's own chrome and cannot be reached.
    const css = readFileSync(resolve(__dirname, '../src/styles/tokens.css'), 'utf8');
    const shell = /\.full-height \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(shell).toContain('height: 100vh');
    expect(shell).toContain('height: 100dvh');
    // The order matters: an engine that does not know dvh must fall back
    // rather than be left with no height at all.
    expect(shell.indexOf('100vh')).toBeLessThan(shell.indexOf('100dvh'));
  });

  it('gives the app shell that height rather than an inline 100vh', () => {
    const app = readFileSync(resolve(__dirname, '../src/App.tsx'), 'utf8');
    expect(app).toContain('full-height');
    expect(app).not.toContain("height: '100vh'");
  });
});

describe('a bill line on a phone', () => {
  /** A shop's real names are long; the test fixtures' were not. */
  const longName = 'Aashirvaad Select Sharbati Atta 10kg Bag';

  function LongTill() {
    const [state] = useState(() => {
      let s = newOrgState('Test');
      return upsertItem(s, { ...item('long', longName, '112500') }, 10, s.stockLocations[0]!.id);
    });
    const [entries, setEntries] = useState<readonly CartEntry[]>([]);
    const bill = computeBill(entries, 'INCLUSIVE', NONE, false, true);
    const app = {
      state, can: () => true, catalogue: state.items.map(toPriced), party: null, partyId: null,
      parties: state.parties, bill, unitCount: entries.reduce((n, e) => n + e.qty, 0),
      mode: 'INCLUSIVE', discount: NONE, roundOff: true, plan: null,
      add: (i: { id: string }) => setEntries((e) => [...e, {
        lineId: `l${e.length}`, qty: 1, item: toPriced(state.items.find((x) => x.id === i.id)!),
      }]),
      setQty: () => {}, remove: () => {},
      search: () => state.items.map(toPriced),
      stockOf: () => 10, sellable: () => ({ own: 10, fromParts: 0, total: 10 }),
      setMode: () => {}, setDiscount: () => {}, setRoundOff: () => {}, setPartyId: () => {},
      createParty: () => {},
    } as unknown as App;
    return createElement(PhoneBilling, { app, onPay: () => {} });
  }

  it('carries the name, the quantity and the amount — and nothing else', () => {
    act(() => { root.render(createElement(LongTill)); });
    click([...host.querySelectorAll('button')].find((b) => b.textContent?.includes(longName))!);
    click(byLabel('Show the bill — 1 units')!);

    // Scoped to the sheet: the same name is on a product card behind it.
    const sheet = host.querySelector('[aria-label="The bill"]')!;
    const row = [...sheet.querySelectorAll('div')]
      .find((d) => (d as HTMLElement).style.gridTemplateColumns === '1fr auto 76px') as HTMLElement;
    expect(row).not.toBeUndefined();

    // The rate, the unit price and the bin are all off it.
    expect(row.textContent).not.toContain('×');
    expect(row.textContent).not.toContain('%');
    expect([...row.querySelectorAll('button')].map((b) => b.getAttribute('aria-label')))
      .toEqual([`Reduce ${longName}`, `Add ${longName}`]);

    // A long name ends in an ellipsis rather than pushing the figures around.
    const nameSpan = [...row.querySelectorAll('span')].find((e) => e.textContent === longName)! as HTMLElement;
    expect(nameSpan.style.textOverflow).toBe('ellipsis');
    expect(nameSpan.style.whiteSpace).toBe('nowrap');
  });

  it('keeps the counter layout on a laptop, where the columns fit', () => {
    screenWidth(1280);
    act(() => { root.render(createElement(LongTill)); });
    // No phone bar at all: the bill has its own column beside the products.
    expect(byLabel('Show the bill — 1 units')).toBeNull();
  });
});

describe('how the bill sheet divides the screen', () => {
  it('gives three tenths to the items and the rest to the work', () => {
    open();
    click(card('Atta 5kg'));
    click(byLabel('Show the bill — 1 units')!);

    const sheet = host.querySelector('[aria-label="The bill"]')!;
    const [, list, rest] = [...sheet.children] as HTMLElement[];
    // The items are a list you check; the customer, the tax treatment, the
    // discount and the amount are what you work on before taking money.
    expect(list.style.flex).toBe('0 0 30%');
    expect(list.style.overflowY).toBe('auto');
    expect(rest.style.flexGrow).toBe('1');
    // And neither is capped at a height that could hide the other.
    expect(rest.style.maxHeight).toBe('');
  });
});
