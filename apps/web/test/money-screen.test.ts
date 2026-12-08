/**
 * The Money screen, mounted in jsdom on a real shop document and driven by clicks.
 *
 * The arithmetic is proved in money.test.ts. This proves the screen wires it up:
 * the opening balance starts tracking, a form records money, and the GST toggle
 * and a typed pot amount change the plan the owner sees.
 */
import { act, createElement, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { basisPoints, type BillDiscount } from '@myshop/domain';
import { Money } from '../src/screens/Money';
import * as M from '../src/state/money';
import {
  addExpense, commitSale, computeBill, newOrgState, toPriced, upsertItem, type AppState, type StoredItem,
} from '../src/state/store';
import type { App } from '../src/state/useApp';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NONE: BillDiscount = { kind: 'PERCENT', bp: basisPoints(0) };
const item: StoredItem = {
  id: 'atta', sku: 'ATTA', unit: 'PCS', barcode: '', name: 'Atta', hsn: '', category: 'Grocery', rateBp: 500,
  costPaise: '20000', retailPaise: '25000', wholesalePaise: null, wholesaleMinQty: null, askAtBilling: false, active: true, imageKey: null,
};

function shop(): AppState {
  let s = newOrgState('Test');
  s = upsertItem(s, item, 100, s.stockLocations[0]!.id);
  const b = computeBill([{ lineId: 'l', item: toPriced(s.items[0]!), qty: 4 }], 'INCLUSIVE', NONE, false, true);
  s = commitSale(s, { bill: b, mode: 'INCLUSIVE', partyId: null, tenders: [{ method: 'CASH', amount: b.totals.total }], staffId: 'u', staffName: 'U' }).state;
  return addExpense(s, { category: 'Rent', amountPaise: '500000', note: '' });
}

let latest: AppState;
let canManage = true;

function Harness({ initial }: { readonly initial: AppState }) {
  const [state, setState] = useState(initial);
  const ref = useRef(state);
  ref.current = state;
  latest = state;
  const apply = (fn: (s: AppState) => M.Recorded) => {
    const r = fn(ref.current);
    if ('error' in r) return r.error;
    setState(r.state);
    return null;
  };
  const who = { staffName: 'Owner' };
  const app = {
    state, can: (p: string) => p !== 'money.manage' || canManage, lists: state.settings.lists,
    startMoney: (c: bigint, b: bigint) => apply((s) => M.startTracking(s, { cashPaise: c, bankPaise: b, ...who })),
    recordPurchase: (a: Omit<M.PurchaseArgs, 'staffName'>) => apply((s) => M.recordPurchase(s, { ...a, ...who })),
    recordMoney: (a: Omit<Parameters<typeof M.recordSimple>[1], 'staffName'>) => apply((s) => M.recordSimple(s, { ...a, ...who })),
    transferMoney: (a: Omit<Parameters<typeof M.recordTransfer>[1], 'staffName'>) => apply((s) => M.recordTransfer(s, { ...a, ...who })),
    countMoney: (a: Omit<Parameters<typeof M.recordCount>[1], 'staffName'>) => apply((s) => M.recordCount(s, { ...a, ...who })),
    undoMoney: (id: string) => apply((s) => M.reverseEntry(s, id, who)),
    saveMoneyPlan: (p: M.MoneyPlan) => setState((s) => M.savePlan(s, p)),
  } as unknown as App;
  return createElement(Money, { app });
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => { canManage = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const mount = (s: AppState) => act(() => { root.render(createElement(Harness, { initial: s })); });
const text = () => document.body.textContent ?? '';
const click = (el: Element) => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
const button = (label: string | RegExp) => {
  const found = [...document.querySelectorAll('button')].find((b) =>
    typeof label === 'string' ? (b.textContent ?? '').trim() === label : label.test(b.textContent ?? ''));
  if (!found) throw new Error(`no button ${label}`);
  return found;
};
const field = (label: string) => {
  const el = document.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement | null;
  if (!el) throw new Error(`no field ${label}`);
  return el;
};
function type(input: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('the Money screen', () => {
  it('asks for the opening balance, then shows the drawer and bank', () => {
    mount(shop());
    expect(text()).toContain('Start tracking this store’s money');
    type(field('Cash in the drawer now'), '1500');
    type(field('Money in the bank now'), '20000');
    click(button('Start tracking'));
    expect(text()).toContain('₹1,500.00');
    expect(text()).toContain('₹20,000.00');
    expect(text()).toContain('SAFE TO SPEND ON STOCK');
  });

  it('hides the recording buttons from someone who may only look', () => {
    canManage = false;
    const started = M.startTracking(shop(), { cashPaise: 1n, bankPaise: 0n, staffName: 'Owner' });
    mount((started as { state: AppState }).state);
    expect(text()).toContain('CASH IN DRAWER');
    expect(() => button(/Stock purchase/)).toThrow();
  });
});

describe('recording money', () => {
  const started = () => (M.startTracking(shop(), { cashPaise: 150000n, bankPaise: 0n, staffName: 'Owner' }) as { state: AppState }).state;

  it('takes owner money out of the drawer and lists it with an undo', () => {
    mount(started());
    click(button('Owner took out'));
    type(field('Amount'), '500');
    click(button('Record'));
    expect(M.balancesAt(latest, latest.currentStoreId).CASH).toBe(150000n - 50000n);
    expect(text()).toContain('Owner took out');
    window.confirm = () => true;
    click(button('Undo'));
    expect(M.balancesAt(latest, latest.currentStoreId).CASH).toBe(150000n);
    expect(() => button('Undo')).toThrow();
  });

  it('shows the refusal in the form instead of closing it', () => {
    mount(started());
    click(button('GST paid'));
    click(button('Record'));
    expect(text()).toContain('Enter an amount above zero.');
  });
});

describe('the plan', () => {
  it('drops the GST row when GST is not counted as going out, and saves only when asked', () => {
    mount(shop());
    click(button('Plan'));
    expect(text()).toContain('GST to pay');
    const toggle = document.querySelector('input[aria-label="Count GST as money going out"]') as HTMLInputElement;
    click(toggle);
    expect(text()).not.toContain('GST to pay');
    expect(M.planOf(latest, latest.currentStoreId)).toBeNull();
    click(button('Save plan'));
    expect(M.planOf(latest, latest.currentStoreId)!.gstAsExpense).toBe(false);
  });

  it('uses a typed income figure for the month', () => {
    mount(shop());
    click(button('Plan'));
    const mine = [...document.querySelectorAll('[role="tablist"][aria-label="Money expected in each month"] button')]
      .find((b) => b.textContent === 'Mine')!;
    click(mine);
    type(field('Money expected in each month a month'), '100000');
    expect(text()).toContain('₹1,00,000.00');
    click(button('Save plan'));
    expect(M.planOf(latest, latest.currentStoreId)!.income).toEqual({ mode: 'MANUAL', monthlyPaise: '10000000' });
  });
});
