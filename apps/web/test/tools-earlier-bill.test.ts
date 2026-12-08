/**
 * Tools → Bill for an earlier sale, driven through the real screen.
 *
 * The one thing these tests exist for: a TAX INVOICE is a sale and an ESTIMATE
 * is not. If an estimate ever took a number out of the invoice series, or ever
 * reached the books, the shop's return would be wrong and the series would
 * have a hole in it.
 */
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { billingDayOf } from '@myshop/domain';
import { Tools } from '../src/screens/Tools';
import {
  addParty, commitSale, computeBill, newOrgState, stockOf, toPriced, upsertItem,
  type AppState, type NewParty, type SavedInvoice, type StoredItem,
} from '../src/state/store';
import type { App } from '../src/state/useApp';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** What the screen printed, instead of opening a print window in jsdom. */
let printed: { html: string; name: string } | null = null;
vi.mock('../src/lib/bill', async (real) => ({
  ...(await real<typeof import('../src/lib/bill')>()),
  printInvoice: (html: string, name: string) => { printed = { html, name }; },
}));

const item = (id: string, name: string, retail: string): StoredItem => ({
  id, sku: id.toUpperCase(), unit: 'PCS', barcode: '', name, hsn: '1101', category: 'Grocery',
  rateBp: 500, costPaise: '6000', retailPaise: retail, wholesalePaise: null, wholesaleMinQty: null,
  askAtBilling: false, active: true, imageKey: null,
});

function shop(): AppState {
  let s = newOrgState('Test');
  const at = s.stockLocations[0]!.id;
  s = upsertItem(s, item('atta', 'Atta 5kg', '30000'), 50, at);
  s = upsertItem(s, item('salt', 'Salt 1kg', '2800'), 50, at);
  return { ...s, parties: [{ id: 'p-1', name: 'Ram', phone: '', isWholesale: false, address: '', note: '' }] };
}

let latest: AppState = shop();

function Harness() {
  const [state, setState] = useState(shop);
  latest = state;
  const loc = state.stockLocations[0]!.id;
  const app = {
    state,
    can: () => true,
    locationId: loc,
    catalogue: state.items.map(toPriced),
    staff: { id: 'u-1', name: 'Ramesh', role: 'OWNER' },
    billEarlier: (input: {
      bill: ReturnType<typeof computeBill>;
      mode: AppState['settings']['defaultPriceMode'];
      partyId: string | null;
      tenders: readonly { method: string; amount: bigint }[];
      at: string;
    }): SavedInvoice | null => {
      const result = commitSale(state, {
        bill: input.bill, mode: input.mode, partyId: input.partyId,
        tenders: input.tenders as never, at: input.at,
        staffId: 'u-1', staffName: 'Ramesh',
      });
      setState(result.state);
      return result.invoice;
    },
    addCustomer: (draft: NewParty) => {
      const { state: next, party } = addParty(state, draft);
      setState(next);
      return party;
    },
  } as unknown as App;
  return createElement(Tools, { app });
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  printed = null;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

const text = () => host.textContent ?? '';
const click = (el: Element) => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
/**
 * A click on something that prints.
 *
 * Making the paper is async now — the biller's signature is fetched before the
 * window opens — so a synchronous click returns before anything is printed.
 */
const clickAndWait = async (el: Element) => {
  await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
};
const byLabel = (label: string) => host.querySelector(`[aria-label="${label}"]`);
const button = (label: string) =>
  [...host.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === label);
function set(el: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}

const openTool = () => {
  act(() => { root.render(createElement(Harness)); });
  // The card carries its explanation too, so match on part of it.
  click([...host.querySelectorAll('button')]
    .find((b) => b.textContent?.includes('Bill for an earlier sale'))!);
};

/** Add one line: search for the item, click it, then set quantity and price. */
const addLine = (itemId: string, name: string, qty: string, price?: string) => {
  void itemId;
  set(byLabel('Search items to add') as HTMLInputElement, name);
  click(byLabel(`Add ${name}`)!);
  set(byLabel(`Quantity of ${name}`) as HTMLInputElement, qty);
  if (price !== undefined) set(byLabel(`Price of ${name}`) as HTMLInputElement, price);
};

describe('the Tools section', () => {
  it('lists the tools, and says more are coming', () => {
    act(() => { root.render(createElement(Harness)); });
    expect(text()).toContain('Bill for an earlier sale');
    expect(text()).toContain('More tools will appear here');
  });
});

describe('a bill for a sale that already happened', () => {
  it('starts on a tax invoice, dated today, and says what that means', () => {
    openTool();
    expect((byLabel('Date of sale') as HTMLInputElement).value).toBe(
      new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10),
    );
    expect(text()).toContain("takes the next number in this store's series");
  });

  it('refuses to be dated in the future', () => {
    openTool();
    const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
    expect((byLabel('Date of sale') as HTMLInputElement).max).toBe(today);
  });

  it('bills it into the books, dated the day it happened', () => {
    openTool();
    set(byLabel('Date of sale') as HTMLInputElement, '2026-08-14');
    set(byLabel('Customer') as HTMLSelectElement, 'p-1');
    addLine('atta', 'Atta 5kg', '2');
    click(button('Bill it')!);

    expect(latest.invoices).toHaveLength(1);
    const inv = latest.invoices[0]!;
    expect(billingDayOf(inv.eventTime)).toBe('2026-08-14');
    expect(inv.partyId).toBe('p-1');
    expect(inv.totalPaise).toBe('60000');
    expect(inv.invoiceNo).not.toBe('');
    // The stock moved on that sale.
    expect(stockOf(latest, latest.stockLocations[0]!.id, 'atta')).toBe(48);
    expect(text()).toContain(`Billed as ${inv.invoiceNo}`);
  });

  it('takes the price that was actually charged, not today’s', () => {
    openTool();
    addLine('atta', 'Atta 5kg', '1', '250');
    click(button('Bill it')!);
    expect(latest.invoices[0]!.totalPaise).toBe('25000');
  });

  it('writes nothing at all for an estimate', async () => {
    openTool();
    click(byLabel('Estimate')!);
    expect(text()).toContain('nothing is written');
    addLine('atta', 'Atta 5kg', '2');
    await clickAndWait(button('Print estimate')!);

    expect(latest.invoices).toEqual([]);
    expect(stockOf(latest, latest.stockLocations[0]!.id, 'atta')).toBe(50);
    expect(text()).toContain('Estimate printed');
  });

  it('prints an estimate that cannot be mistaken for a tax invoice', async () => {
    openTool();
    click(byLabel('Estimate')!);
    addLine('salt', 'Salt 1kg', '3');
    await clickAndWait(button('Print estimate')!);

    expect(printed).not.toBeNull();
    expect(printed!.html).toContain('Estimate');
    expect(printed!.html).toContain('Not a tax invoice');
    // The one thing that must never appear on it.
    expect(printed!.html).not.toContain('Invoice no.');
    expect(printed!.name).toMatch(/^estimate-/);
    // Nor an invoice's declaration, which is what makes a paper an invoice.
    expect(printed!.html).not.toContain('this invoice shows the actual price');
    expect(printed!.html).toContain('not entered in the shop');
  });

  it('prints the real invoice when it is a tax invoice', async () => {
    openTool();
    addLine('salt', 'Salt 1kg', '1');
    await clickAndWait(button('Bill it')!);
    expect(printed!.html).toContain('Invoice no.');
    expect(printed!.html).not.toContain('Not a tax invoice');
    expect(printed!.name).toBe(latest.invoices[0]!.invoiceNo);
  });

  it('will not write an empty bill', () => {
    openTool();
    click(button('Bill it')!);
    expect(latest.invoices).toEqual([]);
  });

  it('drops a line that was added by mistake', () => {
    openTool();
    addLine('atta', 'Atta 5kg', '1');
    addLine('salt', 'Salt 1kg', '1');
    click(byLabel('Remove Atta 5kg')!);
    click(button('Bill it')!);
    expect(latest.invoices[0]!.lines.map((l) => l.sku)).toEqual(['SALT']);
  });

  it('puts an udhar sale on the customer’s khata', () => {
    openTool();
    set(byLabel('Customer') as HTMLSelectElement, 'p-1');
    set(byLabel('Paid by') as HTMLSelectElement, 'CREDIT');
    addLine('atta', 'Atta 5kg', '1');
    click(button('Bill it')!);
    expect(latest.invoices[0]!.onCredit).toBe(true);
    expect(latest.khata.some((k) => k.partyId === 'p-1' && k.direction === 'DEBIT')).toBe(true);
  });
});

describe('a customer who is not written down yet', () => {
  const newCustomer = (name: string, phone = '') => {
    click([...host.querySelectorAll('button')].find((b) => b.textContent?.includes('New customer'))!);
    set(byLabel('New customer name') as HTMLInputElement, name);
    if (phone !== '') set(byLabel('New customer phone') as HTMLInputElement, phone);
    click(button('Add')!);
  };

  it('can be added here, without leaving the half-typed bill', () => {
    openTool();
    addLine('atta', 'Atta 5kg', '1');
    newCustomer('Sunita Devi', '9800000001');

    const made = latest.parties.find((p) => p.name === 'Sunita Devi');
    expect(made).toBeDefined();
    expect(made!.phone).toBe('9800000001');
    // Chosen on this bill, and the line survived.
    expect((byLabel('Customer') as HTMLSelectElement).value).toBe(made!.id);
    expect(text()).toContain('Atta 5kg');
  });

  it('is billed to, like any other customer', () => {
    openTool();
    newCustomer('Sunita Devi');
    addLine('atta', 'Atta 5kg', '1');
    click(button('Bill it')!);
    const made = latest.parties.find((p) => p.name === 'Sunita Devi')!;
    expect(latest.invoices[0]!.partyId).toBe(made.id);
  });

  it('needs a name', () => {
    openTool();
    click([...host.querySelectorAll('button')].find((b) => b.textContent?.includes('New customer'))!);
    click(button('Add')!);
    expect(text()).toContain('needs a name');
    expect(latest.parties).toHaveLength(1);
  });

  it('is not added twice — the one already there is selected instead', () => {
    openTool();
    // The shop already has "Ram"; capitals are not a different customer.
    newCustomer('ram');
    expect(latest.parties).toHaveLength(1);
    expect((byLabel('Customer') as HTMLSelectElement).value).toBe('p-1');
    expect(text()).toContain('already in your customers');
  });

  it('can be abandoned', () => {
    openTool();
    click([...host.querySelectorAll('button')].find((b) => b.textContent?.includes('New customer'))!);
    set(byLabel('New customer name') as HTMLInputElement, 'Half typed');
    click(button('Cancel')!);
    expect(byLabel('New customer name')).toBeNull();
    expect(latest.parties).toHaveLength(1);
  });
});

describe('finding what to add', () => {
  it('searches by name, and adds what is clicked', () => {
    openTool();
    set(byLabel('Search items to add') as HTMLInputElement, 'atta');
    expect(byLabel('Add Atta 5kg')).not.toBeNull();
    expect(byLabel('Add Salt 1kg')).toBeNull();
    click(byLabel('Add Atta 5kg')!);
    expect(byLabel('Quantity of Atta 5kg')).not.toBeNull();
  });

  it('searches by SKU too, in any case', () => {
    openTool();
    set(byLabel('Search items to add') as HTMLInputElement, 'salt');
    expect(byLabel('Add Salt 1kg')).not.toBeNull();
  });

  it('says so when nothing matches', () => {
    openTool();
    set(byLabel('Search items to add') as HTMLInputElement, 'zzzz');
    expect(text()).toContain('Nothing matches');
  });

  it('clears the box once something is added, ready for the next', () => {
    openTool();
    set(byLabel('Search items to add') as HTMLInputElement, 'atta');
    click(byLabel('Add Atta 5kg')!);
    expect((byLabel('Search items to add') as HTMLInputElement).value).toBe('');
  });

  it('shows no list at all until something is typed', () => {
    openTool();
    expect(byLabel('Add Atta 5kg')).toBeNull();
  });
});
