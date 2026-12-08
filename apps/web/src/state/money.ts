/**
 * Money: where it came from, where it went, and what it is meant for.
 *
 * Profit is not cash. A shop can show a profit and still not make rent, because
 * udhar is not in the drawer yet, the GST on every bill belongs to the
 * government, and stock bought is money gone before it is ever an expense. This
 * module follows the MONEY — drawer and bank — so an owner can see what is
 * really free.
 *
 * Nothing here is a second copy of the books. Money that came in with a bill is
 * read from the bill's tenders; a khata payment from the khata; an expense from
 * the expense list. Only money that moved with no other record — stock
 * purchases, the owner putting in or taking out, a cash count, a deposit to the
 * bank — is written here, as append-only `MoneyEntry` rows. A mistake is undone
 * with a reversing entry, never by editing or removing one.
 *
 * Pots are labels on that money, not separate accounts: the money stays in one
 * drawer and one bank, and the plan says how much of it is spoken for.
 */

import { billingDayOf } from '@myshop/domain';
import {
  activeInvoices, appendMoves, listItemsAt, locationOfStore, stamp, uid,
  type AppState, type StockMove, type StoredItem,
} from './store';

/* ------------------------------------------------------------------ types -- */

export type MoneyAccount = 'CASH' | 'BANK';

export type MoneyKind =
  | 'OPENING'     // what the drawer and bank held when tracking started
  | 'PURCHASE'    // stock bought and paid for
  | 'OWNER_IN'    // the owner's own money put into the shop
  | 'OWNER_OUT'   // money the owner took out
  | 'OTHER_IN'    // a loan received, a refund — money in that is not a sale
  | 'GST_PAID'    // tax paid to the government
  | 'TRANSFER'    // drawer to bank or back; two rows sharing a transferId
  | 'COUNT'       // the drawer or bank was counted; the difference is recorded
  | 'REVERSAL';   // undoes one earlier entry

export interface PurchaseLine {
  readonly itemId: string;
  readonly name: string;
  readonly qty: number;
  readonly unitCostPaise: string;
}

export interface MoneyEntry {
  readonly id: string;
  readonly storeId: string;
  readonly kind: MoneyKind;
  readonly account: MoneyAccount;
  /** Signed paise: positive came in, negative went out. */
  readonly amountPaise: string;
  /** When it happened in the shop. */
  readonly eventTime: string;
  /** When the app learned of it. */
  readonly recordedAt: string;
  readonly note: string;
  readonly staffName: string;
  readonly supplier?: string;
  readonly billNo?: string;
  /** GST shown on a supplier's bill — informational, and for the GST pot. */
  readonly gstPaise?: string;
  readonly lines?: readonly PurchaseLine[];
  readonly transferId?: string;
  /** For a COUNT: what was actually there. */
  readonly countedPaise?: string;
  /** For a REVERSAL: the entry it undoes. */
  readonly reverses?: string;
}

/** A pot's monthly amount: from the shop's own history, or typed in. */
export type PotAmount =
  | { readonly mode: 'EXPECTED' }
  | { readonly mode: 'MANUAL'; readonly monthlyPaise: string };

export interface Pot {
  readonly id: string;
  readonly name: string;
  /** The expense head whose spending fills this pot. Null for a pot with no head. */
  readonly category: string | null;
  readonly amount: PotAmount;
  /** Day of the month it falls due, 1–28. */
  readonly dueDay: number | null;
}

export type InventoryRule =
  | { readonly mode: 'PERCENT'; readonly bp: number }
  | { readonly mode: 'MANUAL'; readonly monthlyPaise: string };

export interface MoneyPlan {
  readonly storeId: string;
  /** When tracking began. Money before this is already in the opening balance. */
  readonly startedAt: string | null;
  /**
   * Treat the GST collected on bills as money going out.
   *
   * On: it is set aside first and never counted as free. Off: it stays in the
   * money the plan shares out — for a shop that is not registered, or an owner
   * who handles it elsewhere.
   */
  readonly gstAsExpense: boolean;
  /** Take the GST on supplier bills off what is set aside. Owner's / accountant's call. */
  readonly gstNetOfPurchases: boolean;
  readonly gstDueDay: number | null;
  /** Money expected in each month. */
  readonly income: PotAmount;
  readonly pots: readonly Pot[];
  readonly inventory: InventoryRule;
  /** Never counted as safe to spend. */
  readonly reservePaise: string;
  readonly updatedAt?: string;
}

/* ---------------------------------------------------------------- periods -- */

export type PeriodKind = 'MONTH' | 'QUARTER' | 'YEAR';

export interface Period {
  readonly kind: PeriodKind;
  /** `YYYY-MM` keys, in order. */
  readonly months: readonly string[];
  readonly label: string;
}

/** The month an instant falls in, in shop time (Asia/Kolkata), as `YYYY-MM`. */
export const monthOf = (iso: string): string => billingDayOf(iso).slice(0, 7);

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function addMonths(key: string, n: number): string {
  const [y, m] = key.split('-').map(Number) as [number, number];
  const total = y * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

/**
 * The month, quarter or financial year holding `monthKey`.
 *
 * Quarters and years follow India's financial year, April to March — the year
 * the invoice numbers already reset on (finYearOf).
 */
export function periodOf(kind: PeriodKind, monthKey: string): Period {
  const [y, m] = monthKey.split('-').map(Number) as [number, number];
  if (kind === 'MONTH') {
    return { kind, months: [monthKey], label: `${MONTH_NAMES[m - 1]} ${y}` };
  }
  const fyStart = m >= 4 ? y : y - 1;
  const fy = `FY ${fyStart}–${String(fyStart + 1).slice(-2)}`;
  if (kind === 'YEAR') {
    const first = `${fyStart}-04`;
    return { kind, months: Array.from({ length: 12 }, (_, i) => addMonths(first, i)), label: fy };
  }
  const q = Math.floor(((m - 4 + 12) % 12) / 3);
  const first = addMonths(`${fyStart}-04`, q * 3);
  const months = [first, addMonths(first, 1), addMonths(first, 2)];
  const name = (k: string) => MONTH_NAMES[Number(k.slice(5)) - 1];
  return { kind, months, label: `Q${q + 1} ${fy} · ${name(months[0]!)}–${name(months[2]!)}` };
}

export function shiftPeriod(p: Period, n: number): Period {
  return periodOf(p.kind, addMonths(p.months[0]!, n * p.months.length));
}

/* ------------------------------------------------------------------ flows -- */

export type FlowSource = 'SALE' | 'KHATA' | 'EXPENSE' | Exclude<MoneyKind, 'REVERSAL'>;

/** One movement of money in or out of the drawer or bank. */
export interface Flow {
  readonly at: string;
  readonly account: MoneyAccount;
  /** Signed: positive in, negative out. */
  readonly amount: bigint;
  /** A reversal carries the source of what it undoes, so totals net out. */
  readonly source: FlowSource;
  readonly label: string;
  readonly category: string | null;
  readonly entryId: string | null;
}

const tenderAccount = (method: string): MoneyAccount | null =>
  // A marketplace pays into the bank; udhar is not money anywhere yet.
  method === 'CASH' ? 'CASH' : method === 'UPI' || method === 'CARD' || method === 'MARKETPLACE' ? 'BANK' : null;

/** Money in and out at one store, from every record that moves it. Unsorted. */
export function flowsFor(state: AppState, storeId: string): Flow[] {
  const out: Flow[] = [];
  const firstStore = state.stores[0]?.id ?? storeId;

  for (const inv of activeInvoices(state)) {
    if (inv.storeId !== storeId) continue;
    for (const t of inv.tenders) {
      const account = tenderAccount(t.method);
      if (account === null) continue; // udhar: not money yet
      out.push({
        at: inv.eventTime, account, amount: BigInt(t.amountPaise), source: 'SALE',
        label: `Bill ${inv.invoiceNo}`, category: null, entryId: null,
      });
    }
  }

  for (const k of state.khata) {
    // A payment received. Credit entries that point at a bill are reversals of
    // udhar from a cancelled bill — no money moved.
    if (k.direction !== 'CREDIT' || k.refInvoiceNo !== null) continue;
    const party = state.parties.find((p) => p.id === k.partyId);
    // Older payments carry no store: they belong to the customer's store.
    if ((k.storeId ?? party?.storeId ?? firstStore) !== storeId) continue;
    out.push({
      at: k.eventTime, account: k.account ?? 'CASH', amount: BigInt(k.amountPaise), source: 'KHATA',
      label: `Udhar paid${party ? ` · ${party.name}` : ''}`, category: null, entryId: null,
    });
  }

  for (const e of state.expenses) {
    if (e.storeId !== storeId) continue;
    out.push({
      at: e.at, account: e.account ?? 'CASH', amount: -BigInt(e.amountPaise), source: 'EXPENSE',
      label: e.note ? `${e.category} · ${e.note}` : e.category, category: e.category, entryId: null,
    });
  }

  const entries = state.money ?? [];
  const byId = new Map(entries.map((e) => [e.id, e]));
  for (const m of entries) {
    if (m.storeId !== storeId) continue;
    const undone = m.kind === 'REVERSAL' && m.reverses !== undefined ? byId.get(m.reverses) : undefined;
    const source = (undone?.kind ?? m.kind) as FlowSource;
    if ((source as MoneyKind) === 'REVERSAL') continue; // a reversal of a reversal is refused on entry
    out.push({
      at: m.eventTime, account: m.account, amount: BigInt(m.amountPaise), source,
      label: undone ? `Undone: ${entryLabel(undone)}` : entryLabel(m),
      category: null, entryId: m.id,
    });
  }
  return out;
}

export function entryLabel(m: MoneyEntry): string {
  switch (m.kind) {
    case 'OPENING': return `Opening balance · ${m.account === 'CASH' ? 'drawer' : 'bank'}`;
    case 'PURCHASE': return `Stock bought${m.supplier ? ` · ${m.supplier}` : ''}${m.billNo ? ` · ${m.billNo}` : ''}`;
    case 'OWNER_IN': return `Owner put in${m.note ? ` · ${m.note}` : ''}`;
    case 'OWNER_OUT': return `Owner took out${m.note ? ` · ${m.note}` : ''}`;
    case 'OTHER_IN': return `Money in${m.note ? ` · ${m.note}` : ''}`;
    case 'GST_PAID': return `GST paid${m.note ? ` · ${m.note}` : ''}`;
    case 'TRANSFER': return BigInt(m.amountPaise) < 0n
      ? `Moved out of ${m.account === 'CASH' ? 'drawer' : 'bank'}`
      : `Moved into ${m.account === 'CASH' ? 'drawer' : 'bank'}`;
    case 'COUNT': return `Counted ${m.account === 'CASH' ? 'drawer' : 'bank'}`;
    case 'REVERSAL': return 'Undo';
  }
}

export function planOf(state: AppState, storeId: string): MoneyPlan | null {
  return (state.moneyPlans ?? []).find((p) => p.storeId === storeId) ?? null;
}

/** Flows since tracking started, oldest first. Empty until an opening balance is set. */
export function trackedFlows(state: AppState, storeId: string): Flow[] {
  const start = planOf(state, storeId)?.startedAt ?? null;
  if (start === null) return [];
  // Bills, udhar and expenses from the very instant tracking started are already
  // in the counted opening balance, so they need to be strictly after it. Money
  // entries are written by tracking itself — the opening rows carry that instant.
  return flowsFor(state, storeId)
    .filter((f) => (f.entryId !== null ? f.at >= start : f.at > start))
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

export interface AccountBalances { readonly CASH: bigint; readonly BANK: bigint }

/** What the drawer and bank should hold, from everything tracked up to `until`. */
export function balancesAt(state: AppState, storeId: string, until?: string): AccountBalances {
  let cash = 0n;
  let bank = 0n;
  for (const f of trackedFlows(state, storeId)) {
    if (until !== undefined && f.at > until) continue;
    if (f.account === 'CASH') cash += f.amount; else bank += f.amount;
  }
  return { CASH: cash, BANK: bank };
}

/* -------------------------------------------------------------- recording -- */

interface Who { readonly staffName: string; readonly at?: string }

function entry(
  state: AppState, fields: Omit<MoneyEntry, 'id' | 'storeId' | 'recordedAt' | 'eventTime' | 'staffName'>, who: Who,
): MoneyEntry {
  const now = stamp();
  return {
    id: uid('m'), storeId: state.currentStoreId, recordedAt: now,
    eventTime: who.at ?? now, staffName: who.staffName, ...fields,
  };
}

const append = (state: AppState, rows: readonly MoneyEntry[]): AppState =>
  ({ ...state, money: [...(state.money ?? []), ...rows] });

export type Recorded = { readonly state: AppState } | { readonly error: string };

/** A plan for a store that has none yet: one pot per expense head, amounts from history. */
export function defaultPlan(state: AppState, storeId: string): MoneyPlan {
  const due: Record<string, number> = { Rent: 5, Salaries: 1 };
  return {
    storeId, startedAt: null,
    gstAsExpense: true, gstNetOfPurchases: false, gstDueDay: null,
    income: { mode: 'EXPECTED' },
    pots: state.settings.lists.expenseCategories.map((c) => ({
      id: `pot-${c.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      name: c, category: c, amount: { mode: 'EXPECTED' as const }, dueDay: due[c] ?? null,
    })),
    inventory: { mode: 'PERCENT', bp: 8000 },
    reservePaise: '0',
  };
}

export function savePlan(state: AppState, plan: MoneyPlan): AppState {
  const others = (state.moneyPlans ?? []).filter((p) => p.storeId !== plan.storeId);
  return { ...state, moneyPlans: [...others, { ...plan, updatedAt: stamp() }] };
}

/** Start tracking at this store: what the drawer and bank hold right now. Once only. */
export function startTracking(
  state: AppState, args: { cashPaise: bigint; bankPaise: bigint } & Who,
): Recorded {
  const storeId = state.currentStoreId;
  const plan = planOf(state, storeId) ?? defaultPlan(state, storeId);
  if (plan.startedAt !== null) return { error: 'Money tracking has already started here. Use a count to correct a balance.' };
  if (args.cashPaise < 0n || args.bankPaise < 0n) return { error: 'An opening balance cannot be below zero.' };
  const at = args.at ?? stamp();
  const rows = (['CASH', 'BANK'] as const)
    .map((account) => ({ account, amount: account === 'CASH' ? args.cashPaise : args.bankPaise }))
    .map(({ account, amount }) => entry(state, { kind: 'OPENING', account, amountPaise: amount.toString(), note: '' }, { ...args, at }));
  return { state: savePlan(append(state, rows), { ...plan, startedAt: at }) };
}

const needsStart = (state: AppState): string | null =>
  planOf(state, state.currentStoreId)?.startedAt ? null : 'Set the opening balance first.';

export interface PurchaseArgs extends Who {
  readonly supplier: string;
  readonly billNo: string;
  readonly lines: readonly { readonly itemId: string; readonly qty: number; readonly unitCostPaise: bigint }[];
  /** What was paid now. May be less than the bill; the rest is not tracked yet. */
  readonly paidPaise: bigint;
  readonly gstPaise: bigint;
  readonly account: MoneyAccount;
  readonly note: string;
  /** Also make each line's cost the item's cost price from now on. */
  readonly updateCost: boolean;
}

/** Stock arrives and money leaves, in one step. */
export function recordPurchase(state: AppState, a: PurchaseArgs): Recorded {
  const blocked = needsStart(state);
  if (blocked) return { error: blocked };
  if (a.lines.length === 0 && a.paidPaise === 0n) return { error: 'Add at least one item or an amount paid.' };
  for (const l of a.lines) {
    if (!Number.isInteger(l.qty) || l.qty <= 0) return { error: 'Each quantity must be a whole number above zero.' };
    if (l.unitCostPaise < 0n) return { error: 'A cost cannot be below zero.' };
    if (!state.items.some((i) => i.id === l.itemId)) return { error: 'An item on this purchase no longer exists.' };
  }
  if (a.paidPaise < 0n || a.gstPaise < 0n) return { error: 'Amounts cannot be below zero.' };

  const at = a.at ?? stamp();
  const row = entry(state, {
    kind: 'PURCHASE', account: a.account, amountPaise: (-a.paidPaise).toString(), note: a.note.trim(),
    supplier: a.supplier.trim(), billNo: a.billNo.trim(), gstPaise: a.gstPaise.toString(),
    lines: a.lines.map((l) => ({
      itemId: l.itemId, name: state.items.find((i) => i.id === l.itemId)!.name,
      qty: l.qty, unitCostPaise: l.unitCostPaise.toString(),
    })),
  }, { ...a, at });

  const locationId = locationOfStore(state, state.currentStoreId);
  const supplier = a.supplier.trim();
  const moves: StockMove[] = a.lines.map((l) => ({
    itemId: l.itemId, delta: l.qty, locationId, reason: 'PURCHASE' as const,
    at, ref: a.billNo.trim() || row.id, ...(supplier ? { note: supplier } : {}),
  }));

  // Stock bought for this store puts the item on this store's product list.
  let next = append(appendMoves(listItemsAt(state, a.lines.map((l) => l.itemId), locationId), moves), [row]);
  if (a.updateCost && a.lines.length > 0) {
    const cost = new Map(a.lines.map((l) => [l.itemId, l.unitCostPaise.toString()]));
    const now = stamp();
    next = {
      ...next,
      items: next.items.map((i): StoredItem => (cost.has(i.id) && cost.get(i.id) !== i.costPaise
        ? { ...i, costPaise: cost.get(i.id)!, updatedAt: now } : i)),
    };
  }
  return { state: next };
}

export function recordSimple(
  state: AppState,
  a: { kind: 'OWNER_IN' | 'OWNER_OUT' | 'OTHER_IN' | 'GST_PAID'; account: MoneyAccount; amountPaise: bigint; note: string } & Who,
): Recorded {
  const blocked = needsStart(state);
  if (blocked) return { error: blocked };
  if (a.amountPaise <= 0n) return { error: 'Enter an amount above zero.' };
  const signed = a.kind === 'OWNER_IN' || a.kind === 'OTHER_IN' ? a.amountPaise : -a.amountPaise;
  return { state: append(state, [entry(state, { kind: a.kind, account: a.account, amountPaise: signed.toString(), note: a.note.trim() }, a)]) };
}

/** Drawer to bank, or bank to drawer. Moves money; changes nothing in total. */
export function recordTransfer(
  state: AppState, a: { from: MoneyAccount; amountPaise: bigint; note: string } & Who,
): Recorded {
  const blocked = needsStart(state);
  if (blocked) return { error: blocked };
  if (a.amountPaise <= 0n) return { error: 'Enter an amount above zero.' };
  const transferId = uid('t');
  const to: MoneyAccount = a.from === 'CASH' ? 'BANK' : 'CASH';
  const at = a.at ?? stamp();
  return {
    state: append(state, [
      entry(state, { kind: 'TRANSFER', account: a.from, amountPaise: (-a.amountPaise).toString(), note: a.note.trim(), transferId }, { ...a, at }),
      entry(state, { kind: 'TRANSFER', account: to, amountPaise: a.amountPaise.toString(), note: a.note.trim(), transferId }, { ...a, at }),
    ]),
  };
}

/**
 * The drawer (or bank) was counted. The difference from what the app expected is
 * recorded, so the app agrees with reality from here — and the gap stays visible.
 */
export function recordCount(
  state: AppState, a: { account: MoneyAccount; countedPaise: bigint; note: string } & Who,
): Recorded {
  const blocked = needsStart(state);
  if (blocked) return { error: blocked };
  if (a.countedPaise < 0n) return { error: 'A count cannot be below zero.' };
  const at = a.at ?? stamp();
  const expected = balancesAt(state, state.currentStoreId, at)[a.account];
  return {
    state: append(state, [entry(state, {
      kind: 'COUNT', account: a.account, amountPaise: (a.countedPaise - expected).toString(),
      countedPaise: a.countedPaise.toString(), note: a.note.trim(),
    }, { ...a, at })]),
  };
}

export function reversalOf(state: AppState, entryId: string): MoneyEntry | undefined {
  return (state.money ?? []).find((m) => m.kind === 'REVERSAL' && m.reverses === entryId);
}

/**
 * Undo an entry by adding its opposite. A purchase also takes its stock back
 * out; a transfer undoes both halves. The original stays in the record.
 */
export function reverseEntry(state: AppState, entryId: string, who: Who): Recorded {
  const all = state.money ?? [];
  const target = all.find((m) => m.id === entryId);
  if (target === undefined) return { error: 'That entry could not be found.' };
  if (target.kind === 'REVERSAL') return { error: 'An undo cannot itself be undone. Record the entry again instead.' };
  if (target.kind === 'OPENING') return { error: 'An opening balance is corrected with a count, not undone.' };
  if (target.storeId !== state.currentStoreId) return { error: 'Switch to the store this entry belongs to.' };

  const group = target.transferId !== undefined ? all.filter((m) => m.transferId === target.transferId) : [target];
  if (group.some((m) => reversalOf(state, m.id) !== undefined)) return { error: 'This entry was already undone.' };

  const at = who.at ?? stamp();
  const rows = group.map((m) => entry(state, {
    kind: 'REVERSAL', account: m.account, amountPaise: (-BigInt(m.amountPaise)).toString(),
    note: '', reverses: m.id,
  }, { ...who, at }));

  let next = state;
  if (target.kind === 'PURCHASE' && target.lines !== undefined && target.lines.length > 0) {
    const locationId = locationOfStore(state, target.storeId);
    next = appendMoves(next, target.lines.map((l): StockMove => ({
      itemId: l.itemId, delta: -l.qty, locationId, reason: 'ADJUSTMENT',
      at, ref: target.billNo || target.id, note: 'Purchase undone',
    })));
  }
  return { state: append(next, rows) };
}

/* --------------------------------------------------------------- cashflow -- */

export interface Cashflow {
  readonly moneyIn: {
    readonly cashSales: bigint; readonly bankSales: bigint; readonly udharCollected: bigint;
    readonly ownerIn: bigint; readonly otherIn: bigint; readonly total: bigint;
  };
  readonly moneyOut: {
    readonly purchases: bigint; readonly expenses: bigint;
    readonly byCategory: readonly { readonly name: string; readonly amount: bigint }[];
    readonly gstPaid: bigint; readonly ownerOut: bigint; readonly total: bigint;
  };
  /** Counts that found more (+) or less (−) than expected. */
  readonly countDifference: bigint;
  readonly opening: AccountBalances;
  readonly closing: AccountBalances;
  /** Opening balances entered inside this period. */
  readonly startedWith: bigint;
  /** Information, not money: */
  readonly gstCollected: bigint;
  readonly gstOnPurchases: bigint;
  readonly udharGiven: bigint;
}

function inMonths(months: readonly string[]): (iso: string) => boolean {
  const set = new Set(months);
  return (iso) => set.has(monthOf(iso));
}

/** GST on this store's bills in these months. */
function gstCollectedIn(state: AppState, storeId: string, months: readonly string[]): bigint {
  const hit = inMonths(months);
  return activeInvoices(state)
    .filter((i) => i.storeId === storeId && hit(i.eventTime))
    .reduce((n, i) => n + BigInt(i.taxPaise), 0n);
}

function gstOnPurchasesIn(state: AppState, storeId: string, months: readonly string[]): bigint {
  const hit = inMonths(months);
  const all = state.money ?? [];
  return all
    .filter((m) => m.storeId === storeId && m.kind === 'PURCHASE' && hit(m.eventTime) && reversalOf(state, m.id) === undefined)
    .reduce((n, m) => n + BigInt(m.gstPaise ?? '0'), 0n);
}

export function cashflow(state: AppState, storeId: string, period: Period): Cashflow {
  const hit = inMonths(period.months);
  const start = `${period.months[0]}`;
  // Balances need the opening figure, so they read only what was tracked. Money
  // in and out do not: a sale before tracking began is still a sale.
  const tracked = trackedFlows(state, storeId);
  const before = tracked.filter((f) => monthOf(f.at) < start);
  const trackedDuring = tracked.filter((f) => hit(f.at));
  const during = flowsFor(state, storeId).filter((f) => hit(f.at));

  const sum = (rows: readonly Flow[], pick: (f: Flow) => boolean) => rows.filter(pick).reduce((n, f) => n + f.amount, 0n);
  const bal = (rows: readonly Flow[]): AccountBalances => ({
    CASH: sum(rows, (f) => f.account === 'CASH'), BANK: sum(rows, (f) => f.account === 'BANK'),
  });

  const cashSales = sum(during, (f) => f.source === 'SALE' && f.account === 'CASH');
  const bankSales = sum(during, (f) => f.source === 'SALE' && f.account === 'BANK');
  const udharCollected = sum(during, (f) => f.source === 'KHATA');
  const ownerIn = sum(during, (f) => f.source === 'OWNER_IN');
  const otherIn = sum(during, (f) => f.source === 'OTHER_IN');

  const purchases = -sum(during, (f) => f.source === 'PURCHASE');
  const expenses = -sum(during, (f) => f.source === 'EXPENSE');
  const gstPaid = -sum(during, (f) => f.source === 'GST_PAID');
  const ownerOut = -sum(during, (f) => f.source === 'OWNER_OUT');

  const cats = new Map<string, bigint>();
  for (const f of during) {
    if (f.source === 'EXPENSE' && f.category !== null) cats.set(f.category, (cats.get(f.category) ?? 0n) - f.amount);
  }

  const opening = bal(before);
  const change = bal(trackedDuring);
  const udharGiven = activeInvoices(state)
    .filter((i) => i.storeId === storeId && hit(i.eventTime))
    .reduce((n, i) => n + i.tenders.filter((t) => t.method === 'CREDIT').reduce((m, t) => m + BigInt(t.amountPaise), 0n), 0n);

  return {
    moneyIn: { cashSales, bankSales, udharCollected, ownerIn, otherIn, total: cashSales + bankSales + udharCollected + ownerIn + otherIn },
    moneyOut: {
      purchases, expenses, gstPaid, ownerOut, total: purchases + expenses + gstPaid + ownerOut,
      byCategory: [...cats].map(([name, amount]) => ({ name, amount })).sort((a, b) => (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : 0)),
    },
    countDifference: sum(during, (f) => f.source === 'COUNT'),
    startedWith: sum(during, (f) => f.source === 'OPENING'),
    opening,
    closing: { CASH: opening.CASH + change.CASH, BANK: opening.BANK + change.BANK },
    gstCollected: gstCollectedIn(state, storeId, period.months),
    gstOnPurchases: gstOnPurchasesIn(state, storeId, period.months),
    udharGiven,
  };
}

/* ------------------------------------------------------------ expectation -- */

export interface Expected {
  /** Complete months the averages rest on: up to three, zero when there is no history. */
  readonly basisMonths: number;
  readonly income: bigint;
  readonly gst: bigint;
  readonly gstOnPurchases: bigint;
  readonly byCategory: ReadonlyMap<string, bigint>;
}

/**
 * A normal month for this store, from the last three COMPLETE months.
 *
 * Months before the shop's first record are not counted, so a shop two months
 * old is averaged over two months rather than made to look a third smaller.
 * Uses all history, not only what was tracked since the opening balance: sales
 * and expenses are just as true before tracking began.
 */
export function expectedMonth(state: AppState, storeId: string, nowMonth: string): Expected {
  const flows = flowsFor(state, storeId);
  const firsts = [
    ...flows.map((f) => monthOf(f.at)),
    ...activeInvoices(state).filter((i) => i.storeId === storeId).map((i) => monthOf(i.eventTime)),
  ];
  const first = firsts.length === 0 ? nowMonth : firsts.reduce((a, b) => (a < b ? a : b));
  const months = [1, 2, 3].map((n) => addMonths(nowMonth, -n)).filter((k) => k >= first);
  const n = BigInt(months.length);
  if (n === 0n) return { basisMonths: 0, income: 0n, gst: 0n, gstOnPurchases: 0n, byCategory: new Map() };

  const hit = inMonths(months);
  const during = flows.filter((f) => hit(f.at));
  const income = during.filter((f) => f.source === 'SALE' || f.source === 'KHATA').reduce((s, f) => s + f.amount, 0n);
  const cats = new Map<string, bigint>();
  for (const f of during) {
    if (f.source === 'EXPENSE' && f.category !== null) cats.set(f.category, (cats.get(f.category) ?? 0n) - f.amount);
  }
  // Averages round down to the paise, once, here.
  return {
    basisMonths: months.length,
    income: income / n,
    gst: gstCollectedIn(state, storeId, months) / n,
    gstOnPurchases: gstOnPurchasesIn(state, storeId, months) / n,
    byCategory: new Map([...cats].map(([k, v]) => [k, v / n])),
  };
}

/* ------------------------------------------------------------------- plan -- */

export type PlanRowKind = 'GST' | 'POT' | 'UNPLANNED' | 'INVENTORY' | 'FREE';

export interface PlanRow {
  readonly key: string;
  readonly kind: PlanRowKind;
  readonly label: string;
  /** What the plan sets aside for the whole period. */
  readonly planned: bigint;
  /** What has actually gone out against it in the period so far. */
  readonly spent: bigint;
  readonly source: 'EXPECTED' | 'MANUAL' | 'RULE' | 'REST';
  readonly dueDay: number | null;
  /** A pot on EXPECTED with no history behind it. */
  readonly noHistory: boolean;
}

export interface PlanView {
  readonly period: Period;
  readonly income: { readonly planned: bigint; readonly actual: bigint; readonly source: 'EXPECTED' | 'MANUAL' };
  readonly expected: Expected;
  readonly rows: readonly PlanRow[];
  /** How far the planned outgoings exceed planned income. Zero when they fit. */
  readonly shortBy: bigint;
  /** GST collected on bills in the period so far, whether or not it is set aside. */
  readonly gstCollected: bigint;
}

const monthly = (a: PotAmount, expected: bigint): bigint =>
  a.mode === 'MANUAL' ? BigInt(a.monthlyPaise) : expected;

/**
 * Share a period's money out, in order: GST (when it counts as going out), each
 * pot, then stock, and what is left is free.
 */
export function planView(state: AppState, storeId: string, period: Period, nowMonth: string): PlanView {
  const plan = planOf(state, storeId) ?? defaultPlan(state, storeId);
  const expected = expectedMonth(state, storeId, nowMonth);
  const months = BigInt(period.months.length);
  const flow = cashflow(state, storeId, period);
  // Actuals read every record in the period, not only tracked ones: a sale is a
  // sale whether or not the opening balance had been entered yet.
  const hit = inMonths(period.months);
  const all = flowsFor(state, storeId).filter((f) => hit(f.at));
  const out = (pick: (f: Flow) => boolean) => -all.filter(pick).reduce((n, f) => n + f.amount, 0n);

  const incomePlanned = monthly(plan.income, expected.income) * months;
  const incomeActual = all.filter((f) => f.source === 'SALE' || f.source === 'KHATA').reduce((n, f) => n + f.amount, 0n);

  const rows: PlanRow[] = [];
  if (plan.gstAsExpense) {
    const perMonth = expected.gst - (plan.gstNetOfPurchases ? expected.gstOnPurchases : 0n);
    rows.push({
      key: 'gst', kind: 'GST', label: 'GST to pay', planned: (perMonth > 0n ? perMonth : 0n) * months,
      spent: out((f) => f.source === 'GST_PAID'), source: 'EXPECTED', dueDay: plan.gstDueDay,
      noHistory: expected.basisMonths === 0,
    });
  }

  const potted = new Set<string>();
  for (const pot of plan.pots) {
    if (pot.category !== null) potted.add(pot.category);
    const exp = pot.category !== null ? expected.byCategory.get(pot.category) ?? 0n : 0n;
    rows.push({
      key: pot.id, kind: 'POT', label: pot.name,
      planned: monthly(pot.amount, exp) * months,
      spent: pot.category === null ? 0n : out((f) => f.source === 'EXPENSE' && f.category === pot.category),
      source: pot.amount.mode, dueDay: pot.dueDay,
      noHistory: pot.amount.mode === 'EXPECTED' && (pot.category === null || !expected.byCategory.has(pot.category)),
    });
  }

  const unplanned = out((f) => f.source === 'EXPENSE' && (f.category === null || !potted.has(f.category)));
  if (unplanned > 0n) {
    rows.push({
      key: 'unplanned', kind: 'UNPLANNED', label: 'Expenses with no pot', planned: 0n, spent: unplanned,
      source: 'MANUAL', dueDay: null, noHistory: false,
    });
  }

  const committed = rows.reduce((n, r) => n + r.planned, 0n);
  const afterPots = incomePlanned - committed;
  const inventoryPlanned = plan.inventory.mode === 'MANUAL'
    ? BigInt(plan.inventory.monthlyPaise) * months
    // Percent of what is left, rounded down to the paise. Nothing when nothing is left.
    : afterPots > 0n ? (afterPots * BigInt(plan.inventory.bp)) / 10000n : 0n;
  rows.push({
    key: 'inventory', kind: 'INVENTORY', label: 'Stock buying', planned: inventoryPlanned,
    spent: out((f) => f.source === 'PURCHASE'), source: plan.inventory.mode === 'MANUAL' ? 'MANUAL' : 'RULE',
    dueDay: null, noHistory: false,
  });

  const free = afterPots - inventoryPlanned;
  rows.push({
    key: 'free', kind: 'FREE', label: 'Free cash', planned: free,
    spent: out((f) => f.source === 'OWNER_OUT'), source: 'REST', dueDay: null, noHistory: false,
  });

  return {
    period,
    income: { planned: incomePlanned, actual: incomeActual, source: plan.income.mode },
    expected,
    rows,
    shortBy: free < 0n ? -free : 0n,
    gstCollected: flow.gstCollected,
  };
}

/* ------------------------------------------------------------ safe to spend -- */

export interface Hold { readonly label: string; readonly amount: bigint }

export interface SafeToSpend {
  readonly balances: AccountBalances;
  readonly total: bigint;
  readonly holds: readonly Hold[];
  /** What can go on stock today without touching anything spoken for. */
  readonly safe: bigint;
}

/**
 * Money that can go on stock now: everything held, less the reserve, less what
 * is still due this month from each pot, less GST collected and not yet paid.
 */
export function safeToSpend(state: AppState, storeId: string, nowIso: string): SafeToSpend {
  const plan = planOf(state, storeId) ?? defaultPlan(state, storeId);
  const balances = balancesAt(state, storeId, nowIso);
  const total = balances.CASH + balances.BANK;
  const holds: Hold[] = [];

  const reserve = BigInt(plan.reservePaise);
  if (reserve > 0n) holds.push({ label: 'Reserve', amount: reserve });

  if (plan.gstAsExpense && plan.startedAt !== null) {
    const tracked = trackedFlows(state, storeId);
    const start = plan.startedAt;
    const collected = activeInvoices(state)
      .filter((i) => i.storeId === storeId && i.eventTime >= start && i.eventTime <= nowIso)
      .reduce((n, i) => n + BigInt(i.taxPaise), 0n);
    const onPurchases = plan.gstNetOfPurchases
      ? (state.money ?? []).filter((m) => m.storeId === storeId && m.kind === 'PURCHASE' && m.eventTime >= start && reversalOf(state, m.id) === undefined)
        .reduce((n, m) => n + BigInt(m.gstPaise ?? '0'), 0n)
      : 0n;
    const paid = -tracked.filter((f) => f.source === 'GST_PAID').reduce((n, f) => n + f.amount, 0n);
    const owed = collected - onPurchases - paid;
    if (owed > 0n) holds.push({ label: 'GST collected, not yet paid', amount: owed });
  }

  const view = planView(state, storeId, periodOf('MONTH', monthOf(nowIso)), monthOf(nowIso));
  for (const r of view.rows) {
    if (r.kind !== 'POT') continue;
    const left = r.planned - r.spent;
    if (left > 0n) holds.push({ label: `${r.label} still due this month`, amount: left });
  }

  const held = holds.reduce((n, h) => n + h.amount, 0n);
  const safe = total - held;
  return { balances, total, holds, safe: safe > 0n ? safe : 0n };
}

export interface Due {
  readonly label: string;
  /** `YYYY-MM-DD` */
  readonly date: string;
  readonly amount: bigint;
}

/** What falls due in the next `days` days and is not yet paid this month. */
export function upcomingDues(state: AppState, storeId: string, nowIso: string, days = 14): Due[] {
  const today = billingDayOf(nowIso);
  const month = today.slice(0, 7);
  const view = planView(state, storeId, periodOf('MONTH', month), month);
  const dueDate = (day: number): string => {
    const thisMonth = `${month}-${String(day).padStart(2, '0')}`;
    return thisMonth >= today ? thisMonth : `${addMonths(month, 1)}-${String(day).padStart(2, '0')}`;
  };
  const horizon = new Date(`${today}T00:00:00Z`);
  horizon.setUTCDate(horizon.getUTCDate() + days);
  const last = horizon.toISOString().slice(0, 10);

  const dues: Due[] = [];
  for (const r of view.rows) {
    if (r.dueDay === null || (r.kind !== 'POT' && r.kind !== 'GST')) continue;
    const date = dueDate(r.dueDay);
    if (date > last) continue;
    // Due next month: the whole monthly amount. Due this month: what is not yet paid.
    const amount = date.slice(0, 7) === month ? r.planned - r.spent : r.planned;
    if (amount > 0n) dues.push({ label: r.label, date, amount });
  }
  return dues.sort((a, b) => (a.date < b.date ? -1 : 1));
}
