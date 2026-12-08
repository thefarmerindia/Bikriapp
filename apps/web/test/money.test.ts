import { basisPoints, paise, type BillDiscount } from '@myshop/domain';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { balanceDrift, replayBalances } from '../src/state/balances';
import { mergeStates } from '../src/state/merge';
import {
  balancesAt, cashflow, defaultPlan, expectedMonth, flowsFor, periodOf, planOf, planView,
  recordCount, recordPurchase, recordSimple, recordTransfer, reverseEntry, safeToSpend,
  savePlan, shiftPeriod, startTracking, upcomingDues, type MoneyPlan, type Recorded,
} from '../src/state/money';
import {
  addExpense, addKhataPayment, commitSale, computeBill, newOrgState, stockOf, toPriced, upsertItem,
  type AppState, type PaymentMethod, type StoredItem,
} from '../src/state/store';

const NONE: BillDiscount = { kind: 'PERCENT', bp: basisPoints(0) };
const WHO = { staffName: 'Owner' };

const item = (id: string, retail = '10000'): StoredItem => ({
  id, sku: id.toUpperCase(), unit: 'PCS', barcode: '', name: `Item ${id}`, hsn: '', category: 'Grocery',
  rateBp: 500, costPaise: '6000', retailPaise: retail, wholesalePaise: null, wholesaleMinQty: null,
  askAtBilling: false, active: true, imageKey: null,
});

/** Set the clock to a moment in shop time (IST) for everything that follows. */
const at = (iso: string) => vi.setSystemTime(new Date(iso));
/** A minute passes — a sale is never in the same millisecond as the count before it. */
const later = () => vi.advanceTimersByTime(60_000);

function shop(): AppState {
  let s = newOrgState('Test');
  for (const id of ['a', 'b']) s = upsertItem(s, item(id), 100, s.stockLocations[0]!.id);
  return { ...s, parties: [{ id: 'p-1', name: 'Ram', phone: '', isWholesale: false, address: '', note: '' }] };
}

function sell(s: AppState, method: PaymentMethod, qty = 1): { state: AppState; total: bigint; tax: bigint } {
  const b = computeBill([{ lineId: 'l', item: toPriced(s.items.find((i) => i.id === 'a')!), qty }], 'INCLUSIVE', NONE, false, true);
  const out = commitSale(s, {
    bill: b, mode: 'INCLUSIVE', partyId: method === 'CREDIT' ? 'p-1' : null,
    tenders: [{ method, amount: b.totals.total }], staffId: 'u', staffName: 'U',
  });
  return { state: out.state, total: BigInt(out.invoice.totalPaise), tax: BigInt(out.invoice.taxPaise) };
}

function ok(r: Recorded): AppState {
  if ('error' in r) throw new Error(r.error);
  return r.state;
}

const store = (s: AppState) => s.currentStoreId;
const loc = (s: AppState) => s.stockLocations[0]!.id;

beforeEach(() => { vi.useFakeTimers(); at('2026-09-10T06:00:00.000Z'); });
afterEach(() => { vi.useRealTimers(); });

describe('periods follow the Indian financial year', () => {
  it('puts September in the second quarter, July to September', () => {
    const q = periodOf('QUARTER', '2026-09');
    expect(q.months).toEqual(['2026-07', '2026-08', '2026-09']);
    expect(q.label).toContain('Q2');
  });

  it('runs a year from April to March', () => {
    const y = periodOf('YEAR', '2027-02');
    expect(y.months[0]).toBe('2026-04');
    expect(y.months[11]).toBe('2027-03');
  });

  it('steps back across a year boundary', () => {
    expect(shiftPeriod(periodOf('QUARTER', '2026-05'), -1).months).toEqual(['2026-01', '2026-02', '2026-03']);
    expect(shiftPeriod(periodOf('MONTH', '2026-01'), -1).months).toEqual(['2025-12']);
  });

  it('counts a sale at 1am IST in the month it happened in the shop', () => {
    // 19:00 UTC on 31 August is 00:30 on 1 September in India.
    at('2026-08-31T19:00:00.000Z');
    const s = ok(startTracking(shop(), { cashPaise: 0n, bankPaise: 0n, ...WHO, at: '2026-08-01T00:00:00.000Z' }));
    const sold = sell(s, 'CASH');
    expect(cashflow(sold.state, store(s), periodOf('MONTH', '2026-09')).moneyIn.cashSales).toBe(sold.total);
    expect(cashflow(sold.state, store(s), periodOf('MONTH', '2026-08')).moneyIn.cashSales).toBe(0n);
  });
});

describe('where money from the counter goes', () => {
  it('cash to the drawer, UPI and card to the bank, udhar nowhere yet', () => {
    let s = shop();
    const cash = sell(s, 'CASH'); s = cash.state;
    const upi = sell(s, 'UPI'); s = upi.state;
    const card = sell(s, 'CARD'); s = card.state;
    s = sell(s, 'CREDIT').state;
    const flows = flowsFor(s, store(s));
    expect(flows.filter((f) => f.account === 'CASH').reduce((n, f) => n + f.amount, 0n)).toBe(cash.total);
    expect(flows.filter((f) => f.account === 'BANK').reduce((n, f) => n + f.amount, 0n)).toBe(upi.total + card.total);
    expect(flows).toHaveLength(3);
  });

  it('udhar paid later arrives where it was paid', () => {
    const s = addKhataPayment(sell(shop(), 'CREDIT').state, 'p-1', paise(5000n), 'BANK');
    const flows = flowsFor(s, store(s));
    expect(flows).toEqual([expect.objectContaining({ source: 'KHATA', account: 'BANK', amount: 5000n })]);
  });

  it('an expense leaves the account it was paid from', () => {
    const s = addExpense(shop(), { category: 'Rent', amountPaise: '2500000', note: '', account: 'BANK' });
    expect(flowsFor(s, store(s))).toEqual([expect.objectContaining({ account: 'BANK', amount: -2500000n, category: 'Rent' })]);
  });
});

describe('tracking the drawer and bank', () => {
  it('does not count a bill from the very instant of the opening count twice', () => {
    // The count already includes it.
    const sold = sell(shop(), 'CASH');
    const s = ok(startTracking(sold.state, { cashPaise: 1000n, bankPaise: 0n, ...WHO }));
    expect(balancesAt(s, store(s)).CASH).toBe(1000n);
  });

  it('starts from the opening balance and ignores what came before it', () => {
    let s = sell(shop(), 'CASH').state;            // before tracking: already in the count
    at('2026-09-11T06:00:00.000Z');
    s = ok(startTracking(s, { cashPaise: 120000n, bankPaise: 500000n, ...WHO }));
    at('2026-09-11T07:00:00.000Z');
    const later = sell(s, 'CASH');
    expect(balancesAt(later.state, store(s))).toEqual({ CASH: 120000n + later.total, BANK: 500000n });
  });

  it('starts only once', () => {
    const s = ok(startTracking(shop(), { cashPaise: 0n, bankPaise: 0n, ...WHO }));
    expect(startTracking(s, { cashPaise: 1n, bankPaise: 0n, ...WHO })).toHaveProperty('error');
  });

  it('refuses to record money before the opening balance is set', () => {
    expect(recordSimple(shop(), { kind: 'OWNER_IN', account: 'CASH', amountPaise: 100n, note: '', ...WHO })).toHaveProperty('error');
  });

  it('a transfer moves money between drawer and bank and changes nothing in total', () => {
    let s = ok(startTracking(shop(), { cashPaise: 100000n, bankPaise: 0n, ...WHO }));
    s = ok(recordTransfer(s, { from: 'CASH', amountPaise: 60000n, note: 'deposit', ...WHO }));
    expect(balancesAt(s, store(s))).toEqual({ CASH: 40000n, BANK: 60000n });
    const month = cashflow(s, store(s), periodOf('MONTH', '2026-09'));
    expect(month.moneyIn.total).toBe(0n);
    expect(month.moneyOut.total).toBe(0n);
  });

  it('a count makes the app agree with the drawer, and keeps the gap visible', () => {
    let s = ok(startTracking(shop(), { cashPaise: 100000n, bankPaise: 0n, ...WHO }));
    later();
    s = sell(s, 'CASH').state;
    s = ok(recordCount(s, { account: 'CASH', countedPaise: 105000n, note: '', ...WHO }));
    expect(balancesAt(s, store(s)).CASH).toBe(105000n);
    expect(cashflow(s, store(s), periodOf('MONTH', '2026-09')).countDifference).toBeLessThan(0n);
  });
});

describe('buying stock', () => {
  const purchase = (s: AppState, over: Partial<Parameters<typeof recordPurchase>[1]> = {}) => recordPurchase(s, {
    supplier: 'Metro', billNo: 'M-101', lines: [{ itemId: 'a', qty: 10, unitCostPaise: 5500n }],
    paidPaise: 55000n, gstPaise: 2750n, account: 'BANK', note: '', updateCost: false, ...WHO, ...over,
  });

  it('brings the stock in and takes the money out in one step', () => {
    const s0 = ok(startTracking(shop(), { cashPaise: 0n, bankPaise: 100000n, ...WHO }));
    const s = ok(purchase(s0));
    expect(stockOf(s, loc(s), 'a')).toBe(110);
    expect(balancesAt(s, store(s)).BANK).toBe(45000n);
    expect(balanceDrift(s.balances, replayBalances(s))).toEqual([]);
    expect(s.items.find((i) => i.id === 'a')!.costPaise).toBe('6000');
  });

  it('updates the cost price only when asked', () => {
    const s = ok(purchase(ok(startTracking(shop(), { cashPaise: 0n, bankPaise: 0n, ...WHO })), { updateCost: true }));
    expect(s.items.find((i) => i.id === 'a')!.costPaise).toBe('5500');
  });

  it('is undone by adding the opposite: stock and money come back, the original stays', () => {
    const s1 = ok(purchase(ok(startTracking(shop(), { cashPaise: 0n, bankPaise: 100000n, ...WHO }))));
    const id = s1.money!.find((m) => m.kind === 'PURCHASE')!.id;
    const s2 = ok(reverseEntry(s1, id, WHO));
    expect(stockOf(s2, loc(s2), 'a')).toBe(100);
    expect(balancesAt(s2, store(s2)).BANK).toBe(100000n);
    expect(s2.money!.some((m) => m.id === id)).toBe(true);
    expect(cashflow(s2, store(s2), periodOf('MONTH', '2026-09')).moneyOut.purchases).toBe(0n);
    expect(reverseEntry(s2, id, WHO)).toHaveProperty('error');
    expect(balanceDrift(s2.balances, replayBalances(s2))).toEqual([]);
  });

  it('undoes both halves of a transfer together', () => {
    let s = ok(startTracking(shop(), { cashPaise: 100000n, bankPaise: 0n, ...WHO }));
    s = ok(recordTransfer(s, { from: 'CASH', amountPaise: 60000n, note: '', ...WHO }));
    s = ok(reverseEntry(s, s.money!.find((m) => m.kind === 'TRANSFER')!.id, WHO));
    expect(balancesAt(s, store(s))).toEqual({ CASH: 100000n, BANK: 0n });
  });

  it('refuses quantities that are not whole and above zero', () => {
    const s = ok(startTracking(shop(), { cashPaise: 0n, bankPaise: 0n, ...WHO }));
    expect(purchase(s, { lines: [{ itemId: 'a', qty: 0, unitCostPaise: 1n }] })).toHaveProperty('error');
    expect(purchase(s, { lines: [{ itemId: 'a', qty: 1.5, unitCostPaise: 1n }] })).toHaveProperty('error');
  });
});

describe('the cashflow of a period', () => {
  it('carries the closing balance of one month into the next', () => {
    at('2026-08-05T06:00:00.000Z');
    let s = ok(startTracking(shop(), { cashPaise: 50000n, bankPaise: 0n, ...WHO }));
    later();
    const aug = sell(s, 'CASH'); s = aug.state;
    s = ok(recordSimple(s, { kind: 'OWNER_OUT', account: 'CASH', amountPaise: 10000n, note: '', ...WHO }));
    at('2026-09-05T06:00:00.000Z');
    const sep = sell(s, 'UPI'); s = sep.state;

    const a = cashflow(s, store(s), periodOf('MONTH', '2026-08'));
    const b = cashflow(s, store(s), periodOf('MONTH', '2026-09'));
    expect(a.startedWith).toBe(50000n);
    expect(a.closing).toEqual({ CASH: 50000n + aug.total - 10000n, BANK: 0n });
    expect(b.opening).toEqual(a.closing);
    expect(b.moneyIn.bankSales).toBe(sep.total);
    expect(b.gstCollected).toBe(sep.tax);
  });

  it('shows udhar given as information, not money in', () => {
    const s = ok(startTracking(shop(), { cashPaise: 0n, bankPaise: 0n, ...WHO, at: '2026-09-01T00:00:00.000Z' }));
    const credit = sell(s, 'CREDIT');
    const c = cashflow(credit.state, store(s), periodOf('MONTH', '2026-09'));
    expect(c.udharGiven).toBe(credit.total);
    expect(c.moneyIn.total).toBe(0n);
  });
});

describe('what a normal month looks like', () => {
  it('averages the last three complete months, not the one in progress', () => {
    let s = shop();
    for (const [month, rent] of [['06', 3000000n], ['07', 3000000n], ['08', 3300000n], ['09', 9900000n]] as const) {
      at(`2026-${month}-05T06:00:00.000Z`);
      s = addExpense(s, { category: 'Rent', amountPaise: rent.toString(), note: '' });
    }
    const e = expectedMonth(s, store(s), '2026-09');
    expect(e.basisMonths).toBe(3);
    expect(e.byCategory.get('Rent')).toBe(3100000n);
  });

  it('does not count months before the shop existed', () => {
    at('2026-08-05T06:00:00.000Z');
    const s = addExpense(shop(), { category: 'Rent', amountPaise: '2000000', note: '' });
    const e = expectedMonth(s, store(s), '2026-09');
    expect(e.basisMonths).toBe(1);
    expect(e.byCategory.get('Rent')).toBe(2000000n);
  });

  it('says when there is no history at all', () => {
    expect(expectedMonth(shop(), 'st1', '2026-09').basisMonths).toBe(0);
  });
});

describe('sharing out a month', () => {
  /** The example from the plan: ₹4,00,000 in, pots by hand. */
  function planned(over: Partial<MoneyPlan> = {}): MoneyPlan {
    const base = defaultPlan(shop(), 'st1');
    return {
      ...base,
      income: { mode: 'MANUAL', monthlyPaise: '40000000' },
      pots: [
        { id: 'sal', name: 'Salaries', category: 'Salaries', amount: { mode: 'MANUAL', monthlyPaise: '6000000' }, dueDay: 1 },
        { id: 'rent', name: 'Rent', category: 'Rent', amount: { mode: 'MANUAL', monthlyPaise: '2500000' }, dueDay: 5 },
        { id: 'bills', name: 'Electricity', category: 'Electricity', amount: { mode: 'MANUAL', monthlyPaise: '2200000' }, dueDay: null },
      ],
      inventory: { mode: 'PERCENT', bp: 8000 },
      gstAsExpense: false,
      ...over,
    };
  }

  const row = (v: ReturnType<typeof planView>, key: string) => v.rows.find((r) => r.key === key)!;

  it('fills the pots in order, then stock, and what is left is free', () => {
    const s = savePlan(shop(), planned());
    const v = planView(s, store(s), periodOf('MONTH', '2026-09'), '2026-09');
    // 4,00,000 − 60,000 − 25,000 − 22,000 = 2,93,000; 80% to stock = 2,34,400.
    expect(row(v, 'inventory').planned).toBe(23440000n);
    expect(row(v, 'free').planned).toBe(5860000n);
    expect(v.shortBy).toBe(0n);
  });

  it('scales every figure to a quarter and a year', () => {
    const s = savePlan(shop(), planned());
    const q = planView(s, store(s), periodOf('QUARTER', '2026-09'), '2026-09');
    const y = planView(s, store(s), periodOf('YEAR', '2026-09'), '2026-09');
    expect(row(q, 'free').planned).toBe(5860000n * 3n);
    expect(row(y, 'free').planned).toBe(5860000n * 12n);
  });

  it('sets GST aside first only when the toggle is on', () => {
    let s = shop();
    for (const month of ['06', '07', '08']) {
      at(`2026-${month}-10T06:00:00.000Z`);
      s = sell(s, 'CASH', 10).state;
    }
    const off = planView(savePlan(s, planned()), store(s), periodOf('MONTH', '2026-09'), '2026-09');
    const on = planView(savePlan(s, planned({ gstAsExpense: true })), store(s), periodOf('MONTH', '2026-09'), '2026-09');
    const gst = row(on, 'gst').planned;
    expect(gst).toBeGreaterThan(0n);
    expect(off.rows.some((r) => r.kind === 'GST')).toBe(false);
    // The GST taken first leaves less to share; stock takes 80% of the difference.
    expect(row(off, 'free').planned + row(off, 'inventory').planned - row(on, 'free').planned - row(on, 'inventory').planned).toBe(gst);
  });

  it('uses the shop’s own history for a pot left on expected, and a typed amount when given', () => {
    let s = shop();
    for (const month of ['06', '07', '08']) {
      at(`2026-${month}-05T06:00:00.000Z`);
      s = addExpense(s, { category: 'Transport', amountPaise: '300000', note: '' });
    }
    const expected = planned({
      pots: [{ id: 't', name: 'Transport', category: 'Transport', amount: { mode: 'EXPECTED' }, dueDay: null }],
    });
    const typed = planned({
      pots: [{ id: 't', name: 'Transport', category: 'Transport', amount: { mode: 'MANUAL', monthlyPaise: '500000' }, dueDay: null }],
    });
    expect(row(planView(savePlan(s, expected), store(s), periodOf('MONTH', '2026-09'), '2026-09'), 't').planned).toBe(300000n);
    expect(row(planView(savePlan(s, typed), store(s), periodOf('MONTH', '2026-09'), '2026-09'), 't').planned).toBe(500000n);
  });

  it('shows spending against each pot, and spending with no pot on its own line', () => {
    let s = savePlan(shop(), planned());
    s = addExpense(s, { category: 'Rent', amountPaise: '2500000', note: '' });
    s = addExpense(s, { category: 'Transport', amountPaise: '40000', note: '' });
    const v = planView(s, store(s), periodOf('MONTH', '2026-09'), '2026-09');
    expect(row(v, 'rent').spent).toBe(2500000n);
    expect(row(v, 'unplanned').spent).toBe(40000n);
  });

  it('says by how much the plan does not fit', () => {
    const s = savePlan(shop(), planned({ income: { mode: 'MANUAL', monthlyPaise: '10000000' } }));
    const v = planView(s, store(s), periodOf('MONTH', '2026-09'), '2026-09');
    expect(v.shortBy).toBe(700000n); // 1,00,000 − 1,07,000
    expect(row(v, 'inventory').planned).toBe(0n);
  });
});

describe('safe to spend on stock today', () => {
  it('holds back the reserve, GST not yet paid, and pots still due', () => {
    let s = savePlan(shop(), {
      ...defaultPlan(shop(), 'st1'),
      pots: [{ id: 'rent', name: 'Rent', category: 'Rent', amount: { mode: 'MANUAL', monthlyPaise: '2500000' }, dueDay: 5 }],
      reservePaise: '1000000', gstAsExpense: true,
    });
    s = ok(startTracking(s, { cashPaise: 5000000n, bankPaise: 0n, ...WHO }));
    later();
    const sold = sell(s, 'CASH', 5); s = sold.state;
    s = addExpense(s, { category: 'Rent', amountPaise: '1000000', note: '' });

    const now = new Date().toISOString();
    const safe = safeToSpend(s, store(s), now);
    expect(safe.total).toBe(5000000n + sold.total - 1000000n);
    expect(safe.holds).toEqual([
      { label: 'Reserve', amount: 1000000n },
      { label: 'GST collected, not yet paid', amount: sold.tax },
      { label: 'Rent still due this month', amount: 1500000n },
    ]);
    expect(safe.safe).toBe(safe.total - 1000000n - sold.tax - 1500000n);
  });

  it('never goes below zero', () => {
    let s = savePlan(shop(), { ...defaultPlan(shop(), 'st1'), reservePaise: '99999999' });
    s = ok(startTracking(s, { cashPaise: 100n, bankPaise: 0n, ...WHO }));
    expect(safeToSpend(s, store(s), new Date().toISOString()).safe).toBe(0n);
  });

  it('lists what falls due soon', () => {
    at('2026-09-28T06:00:00.000Z');
    const s = savePlan(shop(), {
      ...defaultPlan(shop(), 'st1'),
      pots: [
        { id: 'sal', name: 'Salaries', category: 'Salaries', amount: { mode: 'MANUAL', monthlyPaise: '6000000' }, dueDay: 1 },
        { id: 'rent', name: 'Rent', category: 'Rent', amount: { mode: 'MANUAL', monthlyPaise: '2500000' }, dueDay: 20 },
      ],
    });
    const dues = upcomingDues(s, store(s), new Date().toISOString(), 7);
    expect(dues).toEqual([{ label: 'Salaries', date: '2026-10-01', amount: 6000000n }]);
  });
});

describe('two devices', () => {
  it('keep every money entry either one recorded', () => {
    const base = ok(startTracking(shop(), { cashPaise: 100000n, bankPaise: 0n, ...WHO }));
    const counter = ok(recordSimple(base, { kind: 'OWNER_OUT', account: 'CASH', amountPaise: 5000n, note: '', ...WHO }));
    const phone = ok(recordSimple(base, { kind: 'OWNER_IN', account: 'CASH', amountPaise: 7000n, note: '', ...WHO }));
    const m = mergeStates(counter, phone).state;
    expect(balancesAt(m, store(m)).CASH).toBe(102000n);
  });

  it('keep the newer plan edit and set the other aside', () => {
    const base = savePlan(shop(), defaultPlan(shop(), 'st1'));
    at('2026-09-10T07:00:00.000Z');
    const counter = savePlan(base, { ...planOf(base, 'st1')!, reservePaise: '100' });
    at('2026-09-10T08:00:00.000Z');
    const phone = savePlan(base, { ...planOf(base, 'st1')!, reservePaise: '200' });
    const m = mergeStates(counter, phone);
    expect(planOf(m.state, 'st1')!.reservePaise).toBe('200');
    expect(m.setAside.some((r) => r.kind === 'moneyPlan')).toBe(true);
  });
});
