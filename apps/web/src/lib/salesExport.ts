/**
 * Building the sales export.
 *
 * Separated from the screen so the money conversion can be tested. It is worth
 * testing: the export this replaces wrote raw paise into the file, so ₹123.45
 * reached Excel as 12345 and every sum anyone built on it was a hundredfold out.
 */

import { billingDayOf, todayBillingDay } from '@myshop/domain';
import type { Cancellation, Party, SavedInvoice } from '../state/store';

/** `YYYY-MM-DD`, n months back from this one, in the shop's own time zone. */
export function monthStart(monthsBack = 0): string {
  const [y = 0, m = 1] = todayBillingDay().split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 - monthsBack, 1));
  return d.toISOString().slice(0, 10);
}

export function monthEnd(monthsBack = 0): string {
  const [y = 0, m = 1] = todayBillingDay().split('-').map(Number);
  // Day 0 of the next month is the last day of this one, leap years included.
  return new Date(Date.UTC(y, m - monthsBack, 0)).toISOString().slice(0, 10);
}

export const PRESETS: readonly { label: string; range: () => { from: string; to: string } }[] = [
  { label: 'This month', range: () => ({ from: monthStart(), to: todayBillingDay() }) },
  { label: 'Last month', range: () => ({ from: monthStart(1), to: monthEnd(1) }) },
  { label: 'This year', range: () => ({ from: `${todayBillingDay().slice(0, 4)}-01-01`, to: todayBillingDay() }) },
];

/**
 * Rupees, as a spreadsheet reads them.
 *
 * The old export wrote raw paise, so ₹123.45 arrived in Excel as 12345 and
 * every total anyone built on top of it was a hundred times too big. Plain
 * digits and a dot — no symbol, no grouping — because a comma or a ₹ turns the
 * cell into text and text does not add up.
 */
export function rupees(p: bigint): string {
  const negative = p < 0n;
  const abs = negative ? -p : p;
  return `${negative ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

const costOf = (inv: SavedInvoice): bigint =>
  inv.lines.reduce((n, l) => n + BigInt(l.costPaise), 0n);

type NameOf = (id: string | null) => Party | null;

/** One row per bill: the shape for a quick look at the month. */
const statusOf = (inv: SavedInvoice, cancelled: ReadonlyMap<string, Cancellation>): string => {
  const c = cancelled.get(inv.id);
  if (c !== undefined) {
    return c.replacedByNo === undefined
      ? 'Withdrawn from the books'
      : `Cancelled — replaced by ${c.replacedByNo}`;
  }
  if (inv.replaces !== undefined) return `Replaces ${inv.replaces.invoiceNo}`;
  return 'Issued';
};

const neg = (p: bigint): string => rupees(-p);

/** By the date column, keeping same-day rows in the order they were written. */
function byDate(rows: string[][]): string[][] {
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => ((a.r[0] ?? '') < (b.r[0] ?? '') ? -1 : (a.r[0] ?? '') > (b.r[0] ?? '') ? 1 : a.i - b.i))
    .map(({ r }) => r);
}

/**
 * One row per bill: the shape for a quick look at the month.
 *
 * A cancelled bill stays in the file — it was issued, and a document that
 * silently vanishes from an export is its own problem — and is followed by a
 * REVERSAL row with every amount negated, dated when it was cancelled. So each
 * money column still sums to what the Sales screen shows, and every document
 * that was ever handed to a customer is accounted for. That is how an
 * append-only ledger reads.
 */
export function billRows(
  invoices: readonly SavedInvoice[], partyName: NameOf, cancellations: readonly Cancellation[] = [],
): string[][] {
  const header = [
    'Date', 'Bill No', 'Customer', 'Phone', 'Tax basis', 'Items',
    'Selling Price (₹)', 'GST (₹)', 'Discount (₹)', 'Round Off (₹)',
    'Total Charged (₹)', 'Cost Price (₹)', 'P&L (₹)', 'Paid By', 'On Credit', 'Status',
  ];
  const cancelled = new Map(cancellations.map((c) => [c.invoiceId, c]));
  const rows: string[][] = [];
  for (const inv of invoices) {
    const party = partyName(inv.partyId);
    const selling = BigInt(inv.taxablePaise);
    const cost = costOf(inv);
    rows.push([
      billingDayOf(inv.eventTime),
      inv.invoiceNo,
      party?.name ?? '',
      party?.phone ?? '',
      inv.mode,
      String(inv.lines.length),
      rupees(selling),
      rupees(BigInt(inv.taxPaise)),
      rupees(BigInt(inv.discountPaise)),
      rupees(BigInt(inv.roundOffPaise)),
      rupees(BigInt(inv.totalPaise)),
      rupees(cost),
      rupees(selling - cost),
      inv.tenders.map((t) => t.method).join(' + '),
      inv.onCredit ? 'yes' : 'no',
      statusOf(inv, cancelled),
    ]);
    const c = cancelled.get(inv.id);
    if (c !== undefined) {
      rows.push([
        billingDayOf(c.at), inv.invoiceNo, party?.name ?? '', party?.phone ?? '', inv.mode,
        String(-inv.lines.length),
        neg(selling), neg(BigInt(inv.taxPaise)), neg(BigInt(inv.discountPaise)),
        neg(BigInt(inv.roundOffPaise)), neg(BigInt(inv.totalPaise)), neg(cost), neg(selling - cost),
        '', '', c.replacedByNo === undefined ? 'Reversal — withdrawn' : `Reversal — replaced by ${c.replacedByNo}`,
      ]);
    }
  }
  return [header, ...byDate(rows)];
}

/**
 * One row per item on every bill — what a GST return and any real stock or
 * margin question actually needs. The bill-level figures repeat on each of its
 * rows so a pivot table works without a second sheet. Cancelled bills get
 * negated reversal lines, exactly as in billRows.
 */
export function lineRows(
  invoices: readonly SavedInvoice[], partyName: NameOf, cancellations: readonly Cancellation[] = [],
): string[][] {
  const header = [
    'Date', 'Bill No', 'Customer', 'SKU', 'Item', 'Qty', 'GST %', 'Price Tier',
    'Unit Price (₹)', 'Discount (₹)', 'Selling Price (₹)', 'GST (₹)',
    'Total (₹)', 'Cost Price (₹)', 'P&L (₹)', 'Status',
  ];
  const cancelled = new Map(cancellations.map((c) => [c.invoiceId, c]));
  const rows: string[][] = [];
  for (const inv of invoices) {
    const party = partyName(inv.partyId);
    const c = cancelled.get(inv.id);
    for (const l of inv.lines) {
      const selling = BigInt(l.taxablePaise);
      const cost = BigInt(l.costPaise);
      rows.push([
        billingDayOf(inv.eventTime),
        inv.invoiceNo,
        party?.name ?? '',
        l.sku,
        l.name,
        String(l.qty),
        (l.rateBp / 100).toString(),
        l.tier,
        rupees(BigInt(l.unitPricePaise)),
        rupees(BigInt(l.discountPaise)),
        rupees(selling),
        rupees(BigInt(l.taxPaise)),
        rupees(BigInt(l.grossPaise)),
        rupees(cost),
        rupees(selling - cost),
        statusOf(inv, cancelled),
      ]);
      if (c !== undefined) {
        rows.push([
          billingDayOf(c.at), inv.invoiceNo, party?.name ?? '', l.sku, l.name,
          String(-l.qty), (l.rateBp / 100).toString(), l.tier,
          rupees(BigInt(l.unitPricePaise)), neg(BigInt(l.discountPaise)), neg(selling),
          neg(BigInt(l.taxPaise)), neg(BigInt(l.grossPaise)), neg(cost), neg(selling - cost),
          c.replacedByNo === undefined ? 'Reversal — withdrawn' : `Reversal — replaced by ${c.replacedByNo}`,
        ]);
      }
    }
  }
  return [header, ...byDate(rows)];
}
