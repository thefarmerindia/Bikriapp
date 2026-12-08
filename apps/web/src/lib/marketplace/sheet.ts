/**
 * A day's orders read from a spreadsheet.
 *
 * Marketplaces hand out an order report as CSV or Excel, and it is a far
 * steadier thing to read than a PDF: real columns, no layout to guess at. The
 * catch is that every one of them names its columns differently — "Sub Order
 * No", "amazon-order-id", "Order Item ID" — so this file knows the names each
 * marketplace uses and finds the column by any of them.
 *
 * A file that uses none of them is not refused: the columns it IS missing are
 * named, so the owner can rename a heading (or use the reference sheet) and
 * try again.
 */

import { normaliseHeader, tableOf } from '@myshop/domain';
import type { ImportedOrder } from './format';

/** The five things an order needs, and every heading known to mean each one. */
const ALIASES = {
  orderId: [
    'orderid', 'orderno', 'ordernumber', 'suborderno', 'subordernumber', 'suborderid',
    'orderitemid', 'amazonorderid', 'orderiteminvoiceid', 'shipmentid', 'awbnumber',
  ],
  day: [
    'orderdate', 'ordereddate', 'orderedon', 'purchasedate', 'date', 'saledate',
    'invoicedate', 'dispatchdate', 'orderdatetime',
  ],
  sku: ['sku', 'skuid', 'sellersku', 'skucode', 'msku', 'itemsku', 'productsku', 'styleid', 'vendorsku'],
  qty: ['qty', 'quantity', 'quantitypurchased', 'qtyordered', 'itemquantity', 'units', 'noofunits'],
  amount: [
    'amount', 'total', 'totalamount', 'itemtotal', 'itemprice', 'sellingprice', 'finalsellingprice',
    'supplierdiscountedprice', 'discountedprice', 'invoiceamount', 'netamount', 'orderamount',
    'productprice', 'price',
  ],
  status: ['status', 'orderstatus', 'itemstatus', 'reasonforcredit', 'reasonforcreditentry', 'shipmentstatus'],
  description: ['productname', 'itemname', 'description', 'title', 'product', 'itemdescription'],
} as const;

type Field = keyof typeof ALIASES;

/** Rows a marketplace marks as gone: they were never a sale, or came back. */
const NOT_A_SALE = /cancel|rto|return|refund|undeliver|lost|damage/i;

/** Which column in this file holds each thing, by the heading it actually used. */
export interface SheetColumns {
  readonly found: Partial<Record<Field, string>>;
  /** Headings as the file spelled them, for showing the owner what was matched. */
  readonly labels: Partial<Record<Field, string>>;
  readonly missing: readonly Field[];
}

const REQUIRED: readonly Field[] = ['orderId', 'day', 'sku', 'qty'];

export function columnsOf(headers: readonly string[]): SheetColumns {
  const keys = headers.map((h) => ({ key: normaliseHeader(h), label: h }));
  const found: Partial<Record<Field, string>> = {};
  const labels: Partial<Record<Field, string>> = {};

  for (const field of Object.keys(ALIASES) as Field[]) {
    // Longest alias first: "quantitypurchased" must win over "quantity".
    const names = [...ALIASES[field]].sort((a, b) => b.length - a.length);
    const hit = names.map((n) => keys.find((k) => k.key === n)).find((k) => k !== undefined)
      ?? names.map((n) => keys.find((k) => k.key.includes(n))).find((k) => k !== undefined);
    if (hit !== undefined) {
      found[field] = hit.key;
      labels[field] = hit.label;
    }
  }
  return { found, labels, missing: REQUIRED.filter((f) => found[f] === undefined) };
}

/**
 * A date, however the file writes it.
 *
 * Spreadsheets are the worst of both worlds: a date can be text in any order,
 * or a number counting days from 1900 because Excel stored it that way. Both
 * are read here; an ambiguous text date is read day-first, as India writes it.
 */
export function readSheetDay(text: string): string | null {
  const t = text.trim();
  if (t === '') return null;

  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (iso !== null) return `${iso[1]}-${iso[2]}-${iso[3]}`;

  const dmy = /^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{2,4})/.exec(t);
  if (dmy !== null) {
    const [, d = '', m = '', y = ''] = dmy;
    const year = y.length === 2 ? `20${y}` : y;
    return valid(`${year}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`);
  }

  // "21 Sep 2026", "Sep 21, 2026", "21-Sep-2026".
  const named = /(\d{1,2})[\s\-]*([A-Za-z]{3,})[\s\-,]*(\d{4})|([A-Za-z]{3,})[\s\-]*(\d{1,2})[\s\-,]*(\d{4})/.exec(t);
  if (named !== null) {
    const day = named[1] ?? named[5] ?? '';
    const monthName = (named[2] ?? named[4] ?? '').slice(0, 3).toLowerCase();
    const year = named[3] ?? named[6] ?? '';
    const month = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(monthName);
    if (month >= 0) return valid(`${year}-${String(month + 1).padStart(2, '0')}-${day.padStart(2, '0')}`);
  }

  // An Excel serial: days since 1899-12-30. Only in the range a shop could mean.
  const serial = Number(t);
  if (Number.isFinite(serial) && serial > 20000 && serial < 60000) {
    return new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000).toISOString().slice(0, 10);
  }
  return null;
}

const valid = (iso: string): string | null =>
  (/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(iso) ? iso : null);

/** ₹1,234.50, "Rs. 1234", "1234.50" → paise. Null when it is not a number. */
export function readSheetMoney(text: string): string | null {
  const t = text.replace(/[₹\s,]|Rs\.?|INR/gi, '').trim();
  if (!/^-?\d+(\.\d{1,2})?$/.test(t)) return null;
  const negative = t.startsWith('-');
  const [whole = '0', frac = ''] = t.replace('-', '').split('.');
  const value = BigInt(whole) * 100n + BigInt(frac.padEnd(2, '0'));
  return (negative ? -value : value).toString();
}

export interface SheetReading {
  readonly orders: readonly ImportedOrder[];
  readonly columns: SheetColumns;
  /** Rows that could not be used, with the line number and why. */
  readonly problems: readonly { readonly page: number; readonly why: string }[];
  /** Rows the file itself marks as cancelled, returned or lost. */
  readonly skipped: number;
}

/**
 * Every order in the sheet.
 *
 * One row is one line of one order, so rows sharing an order number are joined
 * — which is how a two-item order arrives in every report of this kind.
 */
export function ordersFromGrid(
  grid: readonly (readonly string[])[], dayOverride?: string,
): SheetReading {
  const table = tableOf(grid);
  const columns = columnsOf(table.headers);
  // With a date chosen, a report that carries no date column is still readable.
  const missing = dayOverride === undefined ? columns.missing : columns.missing.filter((f) => f !== 'day');
  if (missing.length > 0) {
    return { orders: [], columns: { ...columns, missing }, problems: [], skipped: 0 };
  }

  const col = columns.found;
  const orders = new Map<string, ImportedOrder>();
  const problems: { page: number; why: string }[] = [];
  let skipped = 0;

  table.rows.forEach((row, i) => {
    const line = table.lineOf[i] ?? i + 2;
    const status = col.status !== undefined ? row[col.status] ?? '' : '';
    if (NOT_A_SALE.test(status)) { skipped += 1; return; }

    const orderId = (row[col.orderId!] ?? '').trim();
    const day = dayOverride ?? (col.day === undefined ? null : readSheetDay(row[col.day] ?? ''));
    const sku = (row[col.sku!] ?? '').trim();
    const qty = Number((row[col.qty!] ?? '').trim());

    if (orderId === '' || day === null || sku === '' || !Number.isInteger(qty) || qty <= 0) {
      problems.push({
        page: line,
        why: orderId === '' ? 'no order number'
          : day === null ? 'no date it could read'
            : sku === '' ? 'no SKU'
              : 'quantity is not a whole number above zero',
      });
      return;
    }

    const amount = col.amount !== undefined ? readSheetMoney(row[col.amount] ?? '') : null;
    const lineRow = {
      sku,
      description: col.description !== undefined ? (row[col.description] ?? '').trim() : '',
      qty,
      amountPaise: amount,
    };

    const prev = orders.get(orderId);
    orders.set(orderId, prev === undefined
      ? {
        orderId, day, page: line, cashOnDelivery: false, lines: [lineRow],
        totalPaise: amount,
      }
      : {
        ...prev,
        lines: [...prev.lines, lineRow],
        totalPaise: prev.totalPaise !== null && amount !== null
          ? (BigInt(prev.totalPaise) + BigInt(amount)).toString()
          : prev.totalPaise ?? amount,
      });
  });

  return { orders: [...orders.values()], columns: { ...columns, missing }, problems, skipped };
}

/* ------------------------------------------------------------- reference -- */

/** The columns the reference sheet carries, with what each one is for. */
export const REFERENCE_COLUMNS: readonly { header: string; needed: boolean; help: string; examples: readonly string[] }[] = [
  { header: 'Order ID', needed: true, help: 'The marketplace order or sub-order number. It is what stops the same sale being taken in twice.', examples: ['333645915538767105', 'OD338684113222924100', '171-9780347-6317138'] },
  { header: 'Order Date', needed: true, help: 'The day the customer ordered. 21-09-2026, 2026-09-21 and 21 Sep 2026 are all read.', examples: ['21-09-2026', '21-09-2026', '2026-09-21'] },
  { header: 'SKU', needed: true, help: 'Your own code for the product, as it is in your items.', examples: ['TF-GTK-009', 'TF-GTK-066', 'TF-GTK-027'] },
  { header: 'Quantity', needed: true, help: 'How many were sold. A whole number above zero.', examples: ['1', '2', '1'] },
  { header: 'Amount', needed: false, help: 'What the customer paid for this line, including GST. Left out, the sale is recorded at your own price.', examples: ['278.00', '428.00', '379.00'] },
  { header: 'Product Name', needed: false, help: 'Only shown to you while checking the import.', examples: ['Garden tool set of 5', '6 Teeth Hand Cultivator', 'Garden Shears'] },
  { header: 'Status', needed: false, help: 'If it says cancelled, returned, RTO or refunded, the row is skipped.', examples: ['Delivered', 'Delivered', 'Cancelled'] },
];

/** The reference sheet: one row of headings, three examples, then what each column means. */
export function referenceRows(): string[][] {
  return [
    REFERENCE_COLUMNS.map((c) => c.header),
    ...[0, 1, 2].map((n) => REFERENCE_COLUMNS.map((c) => c.examples[n] ?? '')),
    [],
    ['Column', 'Needed?', 'What goes in it'],
    ...REFERENCE_COLUMNS.map((c) => [c.header, c.needed ? 'Yes' : 'Optional', c.help]),
    [],
    ['Your marketplace’s own report works too — Meesho, Amazon and Flipkart column names are recognised as they come.'],
    ['One row per product. Two rows sharing an order number are one order with two products.'],
  ];
}
