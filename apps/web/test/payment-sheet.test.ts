/**
 * The payment sheet, mounted for real in jsdom and driven by clicks.
 *
 * Written first as a reproduction: a shopkeeper reported that udhar/khata was
 * "not there" at payment. It was there, labelled "Credit" — and tapping it did
 * not work. The sheet opens with the whole bill pre-filled as cash, and tapping
 * any other method filled in the whole bill AGAIN, so the sheet said "₹X more
 * than the bill" and Complete stayed disabled. UPI and Card did the same.
 */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { paise, type Paise } from '@myshop/domain';
import { PaymentSheet } from '../src/components/PaymentSheet';
import type { App } from '../src/state/useApp';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TOTAL = paise(30_900n); // ₹309.00
const ram = { id: 'p-1', name: 'Ramesh Traders', phone: '9876543210', isWholesale: false, address: '', note: '' };

type Tender = { method: string; amount: Paise };

function fakeApp(over: { party?: typeof ram | null; owes?: bigint; deviceReady?: boolean; deviceError?: string | null } = {}) {
  const party = over.party === undefined ? ram : over.party;
  const taken: Tender[][] = [];
  const app = {
    plan: null,
    bill: { totals: { total: TOTAL }, lines: [{}] },
    partyId: party?.id ?? null,
    party,
    nextInvoiceNo: 'SHR1A/2627/00009',
    deviceReady: over.deviceReady ?? true,
    deviceError: over.deviceError ?? null,
    state: { parties: [ram] },
    parties: [ram],
    balanceOf: () => over.owes ?? 0n,
    setPartyId: () => {},
    createParty: () => {},
    takePayment: (tenders: Tender[]) => { taken.push(tenders); return { invoiceNo: 'SHR1/2627/00009' }; },
  } as unknown as App;
  return { app, taken };
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const mount = (app: App) => act(() => {
  root.render(createElement(PaymentSheet, { app, onClose: () => {}, onDone: () => {} }));
});
const buttons = () => [...host.querySelectorAll('button')];
const method = (re: RegExp) => buttons().find((b) => re.test((b.textContent ?? '').trim()))!;
const UDHAR = /^(Credit|Udhar)/;
const click = (el: Element) => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
const complete = () => buttons().find((b) => (b.textContent ?? '').includes('Complete'))!;
const text = () => host.textContent ?? '';

/** The amount field on the row for a method, found by the row's own label. */
function amountField(re: RegExp): HTMLInputElement {
  const row = [...host.querySelectorAll('div')].find((d) => {
    const kids = [...d.children];
    const label = kids.find((k) => k.tagName === 'SPAN');
    return label !== undefined && re.test((label.textContent ?? '').trim())
      && kids.some((k) => k.tagName === 'INPUT');
  });
  if (row === undefined) throw new Error(`no amount row for ${re}`);
  return [...row.children].find((k) => k.tagName === 'INPUT') as HTMLInputElement;
}
function type(input: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('paying a bill', () => {
  it('opens with the whole bill in cash, ready to complete', () => {
    const { app } = fakeApp();
    mount(app);
    expect(complete().disabled).toBe(false);
  });

  it('tapping Udhar puts the whole bill on the khata — it does not double it', () => {
    const { app, taken } = fakeApp();
    mount(app);
    click(method(UDHAR));
    expect(text()).not.toContain('more than the bill');
    expect(complete().disabled).toBe(false);
    click(complete());
    expect(taken).toEqual([[{ method: 'CREDIT', amount: TOTAL }]]);
  });

  it('tapping UPI moves the whole bill to UPI, the same way', () => {
    const { app, taken } = fakeApp();
    mount(app);
    click(method(/^UPI$/));
    expect(complete().disabled).toBe(false);
    click(complete());
    expect(taken).toEqual([[{ method: 'UPI', amount: TOTAL }]]);
  });

  it('splits a bill: some cash now, the rest on udhar', () => {
    const { app, taken } = fakeApp();
    mount(app);
    click(method(UDHAR));
    type(amountField(UDHAR), '209.00');
    click(method(/^Cash$/));
    expect(amountField(/^Cash$/).value).toBe('100.00');
    click(complete());
    expect(taken[0]).toEqual(expect.arrayContaining([
      { method: 'CREDIT', amount: paise(20_900n) },
      { method: 'CASH', amount: paise(10_000n) },
    ]));
  });

  it('udhar with no customer offers to pick one right there in the sheet', () => {
    const { app } = fakeApp({ party: null });
    mount(app);
    click(method(UDHAR));
    expect(complete().disabled).toBe(true);
    // The customer picker, inside the sheet — not "go back to the billing screen".
    expect(text()).toMatch(/pick customer/i);
    expect(text()).not.toMatch(/on the billing screen first/i);
  });

  it('shows what the customer owes now and will owe after this bill', () => {
    const { app } = fakeApp({ owes: 120_000n }); // owes ₹1,200 already
    mount(app);
    click(method(UDHAR));
    expect(text()).toContain('1,200.00');
    expect(text()).toContain('1,509.00');
  });

  it('will not take a bill until this device’s bill numbers are confirmed', () => {
    // Another device could be holding the same letter until the cloud confirms.
    const { app, taken } = fakeApp({ deviceReady: false });
    mount(app);
    expect(complete().disabled).toBe(true);
    expect(text()).toMatch(/Setting up this device/);
    click(complete());
    expect(taken).toEqual([]);
  });

  it('says exactly what is wrong when the series cannot take a device letter', () => {
    const { app } = fakeApp({ deviceReady: false, deviceError: 'This store’s bill series leaves no room for a device letter.' });
    mount(app);
    expect(text()).toContain('no room for a device letter');
  });
});
