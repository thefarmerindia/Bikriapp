/**
 * Reading a day's sales out of a marketplace PDF.
 *
 * A format is DATA, not code: a fingerprint that recognises the file, and a
 * handful of rules saying where the order number, the date and the item rows
 * are. Built-in formats ship with the app; ones a shop teaches itself are the
 * same shape and are saved in the shop document, so they sync to its other
 * devices and survive a new version of the app.
 *
 * Nothing here decides anything about the books. It reads a file and returns
 * what it found, with the confidence it has and the lines it could not read —
 * the owner sees all of that before a single bill is made.
 */

import { rowsOf, type PdfText, type TextRow } from '../pdf/text';

/* ------------------------------------------------------------------ rules -- */

/** One value, found on a page. */
export type FieldRule =
  /** A pattern over the page's text, one row per line. Group 1 is the value. */
  | { readonly kind: 'REGEX'; readonly pattern: string }
  /**
   * A table whose header names the columns: the value sits under the header
   * `column`. The first non-empty cell within `gap` points BELOW the header is
   * taken — a wrapped address on the other side of the page can push the values
   * down a row, while anything far below belongs to another part of the page.
   */
  | { readonly kind: 'COLUMN'; readonly header: string; readonly column: string; readonly gap?: number };

/** The item rows: a table under a header, or every row matching a pattern. */
export type LineRule =
  | {
    readonly kind: 'TABLE';
    /** Text that identifies the header row (all of it must appear there). */
    readonly header: readonly string[];
    readonly sku: string;
    readonly qty: string;
    readonly amount?: string;
    readonly description?: string;
    /** Stop at the first row whose text matches this. */
    readonly stopAt?: string;
  }
  | {
    readonly kind: 'ROW_REGEX';
    readonly pattern: string;
    readonly sku: number;
    readonly qty: number;
    readonly amount?: number;
    readonly description?: number;
  }
  /**
   * The SKU and the numbers are on the same row — or near it.
   *
   * An invoice wraps a long product name over three lines, and the amounts sit
   * on whichever of them the layout chose; on one real Amazon invoice the SKU
   * is a line BELOW its own prices. Each SKU is paired with the nearest row of
   * numbers within `within` rows, each row of numbers used once.
   */
  | {
    readonly kind: 'NEAR';
    /** Group 1 is the SKU. */
    readonly skuPattern: string;
    /** Group 1 is the quantity, group 2 what was paid. */
    readonly rowPattern: string;
    readonly within?: number;
  };

export interface SalesFormat {
  readonly id: string;
  /** What the owner calls it: "Meesho order labels". */
  readonly name: string;
  /** Who the sale went through — the daily bill is grouped by this. */
  readonly marketplace: string;
  readonly builtIn: boolean;
  /** Every one of these must appear in the document for the format to match. */
  readonly signatures: readonly string[];
  readonly lines: LineRule;
  readonly orderId: FieldRule;
  readonly date: FieldRule;
  /** dd.mm.yyyy, dd-mm-yyyy, yyyy-mm-dd … how the date above is written. */
  readonly dateOrder: 'DMY' | 'YMD';
  readonly total?: FieldRule;
  /** Matches when the order was paid on delivery; absent means always prepaid. */
  readonly cashOnDelivery?: FieldRule;
  readonly updatedAt?: string;
}

/**
 * The rupee in front of an amount — or whatever stands in for it.
 *
 * Marketplaces print ₹, "Rs.", "INR" or nothing, and a PDF whose font lacks the
 * rupee sign hands back some other character entirely. The mark is never the
 * thing being read, so it is matched loosely and the digits do the work.
 */
const CURRENCY = '(?:[^\\d\\s]{0,4}\\s*)?';

/* --------------------------------------------------------------- built-in -- */

/**
 * The three formats seen in real seller files (22 September 2026). Each was
 * written against an actual document, and the fixtures in the tests copy those
 * documents' layout exactly — with invented customers.
 */
export const BUILT_IN: readonly SalesFormat[] = [
  {
    id: 'meesho-label',
    name: 'Meesho order labels',
    marketplace: 'Meesho',
    builtIn: true,
    // The word "Meesho" appears nowhere on the label; these two rows do.
    signatures: ['Product Details', 'Purchase Order No.'],
    lines: { kind: 'TABLE', header: ['SKU', 'Size', 'Qty', 'Color', 'Order No.'], sku: 'SKU', qty: 'Qty', stopAt: 'TAX INVOICE' },
    orderId: { kind: 'COLUMN', header: 'Purchase Order No.', column: 'Purchase Order No.' },
    date: { kind: 'COLUMN', header: 'Purchase Order No.', column: 'Order Date' },
    dateOrder: 'DMY',
    total: { kind: 'REGEX', pattern: 'Total\\s+(?:Rs\\.[\\d,.]+\\s+)?Rs\\.([\\d,]+\\.\\d{2})\\s*$' },
    cashOnDelivery: { kind: 'REGEX', pattern: '\\b(COD)\\b' },
  },
  {
    id: 'flipkart-label',
    name: 'Flipkart invoice labels',
    marketplace: 'Flipkart',
    builtIn: true,
    signatures: ['Order Id:', 'TOTAL QTY:'],
    // "1 TF-GTK-066 | THEFARMER 6 Teeth Hand Cultivator / Rake Garden 1"
    lines: { kind: 'ROW_REGEX', pattern: '^\\d+\\s+([A-Za-z0-9][A-Za-z0-9._/-]{2,})\\s*\\|\\s*(.+?)\\s+(\\d+)$', sku: 1, description: 2, qty: 3 },
    // The label and the value are on two rows: "Order Id: | Invoice No:" then
    // "OD3386… | NUAN7…". Read down the column, not along the row.
    orderId: { kind: 'COLUMN', header: 'Order Id:', column: 'Order Id:' },
    date: { kind: 'REGEX', pattern: 'Order Date:\\s*(\\d{2}-\\d{2}-\\d{4})' },
    dateOrder: 'DMY',
    total: { kind: 'REGEX', pattern: 'TOTAL PRICE:\\s*([\\d,]+\\.\\d{2})' },
    cashOnDelivery: { kind: 'REGEX', pattern: '\\b(COD)\\b' },
  },
  {
    id: 'amazon-invoice',
    name: 'Amazon tax invoices',
    marketplace: 'Amazon',
    builtIn: true,
    signatures: ['Tax Invoice/Bill of Supply/Cash Memo', 'Order Number:'],
    // "… | B0G6V52PD9 ( TF-GTK-027 ) ₹360.95 1 ₹360.95 5% IGST ₹18.05 ₹379.00"
    lines: {
      kind: 'NEAR',
      // The SKU is printed inside brackets after the ASIN, at the end of a
      // product name that may wrap over three lines. The amounts sit on one of
      // those lines — not always the SKU's own.
      skuPattern: '[A-Z0-9]{10}\\s*\\(\\s*([A-Za-z0-9][A-Za-z0-9._/-]{2,})\\s*\\)',
      // Unit price, quantity, then amount before tax, the tax, and last of all
      // what the customer paid — which is the figure the bill needs.
      rowPattern: CURRENCY + '[\\d,]+\\.\\d{2}\\s+(\\d+)\\s+.*?([\\d,]+\\.\\d{2})\\s*$',
    },
    orderId: { kind: 'REGEX', pattern: 'Order Number:\\s*([0-9-]+)' },
    date: { kind: 'REGEX', pattern: 'Order Date:\\s*(\\d{2}\\.\\d{2}\\.\\d{4})' },
    dateOrder: 'DMY',
    total: { kind: 'REGEX', pattern: 'TOTAL:\\s*(?:' + CURRENCY + '[\\d,]+\\.\\d{2}\\s+)?' + CURRENCY + '([\\d,]+\\.\\d{2})' },
  },
];

/* ------------------------------------------------------------ recognising -- */

export interface Detection {
  readonly format: SalesFormat | null;
  /** 0–1. Below `SURE` the owner is asked rather than told. */
  readonly confidence: number;
  /** Every format that matched at all, best first — for "not this one?". */
  readonly candidates: readonly { readonly format: SalesFormat; readonly confidence: number }[];
}

export const SURE = 0.75;

/**
 * Which format this file is in.
 *
 * A fingerprint is scored, not merely matched: a file that carries three of a
 * format's four marks is probably that format with a changed heading, and is
 * offered with a lower confidence instead of being silently refused.
 */
export function detectFormat(text: PdfText, formats: readonly SalesFormat[] = BUILT_IN): Detection {
  const whole = rowsOf(text).map((r) => r.text).join('\n');
  const scored = formats
    .map((format) => {
      const hits = format.signatures.filter((s) => whole.includes(s)).length;
      return { format, confidence: format.signatures.length === 0 ? 0 : hits / format.signatures.length };
    })
    .filter((c) => c.confidence > 0)
    .sort((a, b) => b.confidence - a.confidence);

  const best = scored[0];
  return {
    format: best !== undefined && best.confidence >= SURE ? best.format : null,
    confidence: best?.confidence ?? 0,
    candidates: scored,
  };
}

/* -------------------------------------------------------------- extracting -- */

export interface ImportedLine {
  readonly sku: string;
  readonly description: string;
  readonly qty: number;
  /** What the customer paid for this line, in paise. Null when the file says only a total. */
  readonly amountPaise: string | null;
}

export interface ImportedOrder {
  readonly orderId: string;
  /** `YYYY-MM-DD`, the day the order was placed. */
  readonly day: string;
  readonly lines: readonly ImportedLine[];
  readonly totalPaise: string | null;
  readonly cashOnDelivery: boolean;
  /** 1-based page it was read from, for "show me where this came from". */
  readonly page: number;
}

export interface Extraction {
  readonly orders: readonly ImportedOrder[];
  /** Pages that matched the format but yielded nothing usable, with why. */
  readonly problems: readonly { readonly page: number; readonly why: string }[];
}

const money = (text: string): string | null => {
  const m = /(-?[\d,]+(?:\.\d{1,2})?)/.exec(text.replace(/[₹\s]|Rs\.?/g, ''));
  if (m === null) return null;
  const [whole = '0', frac = ''] = m[1]!.replace(/,/g, '').split('.');
  const sign = whole.startsWith('-') ? -1n : 1n;
  const value = BigInt(whole.replace('-', '')) * 100n + BigInt(frac.padEnd(2, '0').slice(0, 2));
  return (sign * value).toString();
};

/** `21.09.2026`, `21-09-2026`, `2026-09-21` → `2026-09-21`. Null when it is not a date. */
export function readDay(text: string, order: 'DMY' | 'YMD'): string | null {
  const m = /(\d{2,4})[.\-/](\d{1,2})[.\-/](\d{2,4})/.exec(text);
  if (m === null) return null;
  const [, a = '', b = '', c = ''] = m;
  const [y, mo, d] = order === 'YMD' ? [a, b, c] : [c, b, a];
  const year = y.length === 2 ? `20${y}` : y;
  if (year.length !== 4) return null;
  const iso = `${year}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
  return /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(iso) ? iso : null;
}

/** The pieces of a row that fall under a header column, as one string. */
function cell(row: TextRow, from: number, to: number): string {
  return row.pieces
    .filter((p) => p.x + p.width * 0.5 >= from && p.x < to)
    .map((p) => p.text).join(' ').replace(/\s+/g, ' ').trim();
}

function headerRow(rows: readonly TextRow[], header: readonly string[] | string): TextRow | null {
  const marks = typeof header === 'string' ? [header] : header;
  return rows.find((r) => marks.every((m) => r.text.includes(m))) ?? null;
}

/** Where each header word starts, and where the next one does. */
function columns(row: TextRow): Map<string, { from: number; to: number }> {
  const out = new Map<string, { from: number; to: number }>();
  row.pieces.forEach((p, i) => {
    const next = row.pieces[i + 1];
    // A header cell may hold two labels ("SKU ID | Description"); index both.
    for (const label of p.text.split('|').map((t) => t.trim()).filter((t) => t !== '')) {
      out.set(label, { from: p.x - 6, to: next === undefined ? Number.MAX_SAFE_INTEGER : next.x - 2 });
    }
  });
  return out;
}

function field(rule: FieldRule, rows: readonly TextRow[], pageText: string): string | null {
  if (rule.kind === 'REGEX') {
    const m = new RegExp(rule.pattern, 'm').exec(pageText);
    return m?.[1]?.trim() ?? null;
  }
  const head = headerRow(rows, rule.header);
  if (head === null) return null;
  const col = columns(head).get(rule.column);
  if (col === undefined) return null;
  for (const row of rows.slice(rows.indexOf(head) + 1)) {
    if (row.y - head.y > (rule.gap ?? 26)) break;
    const value = cell(row, col.from, col.to);
    if (value !== '') return value;
  }
  return null;
}

function linesOfPage(rule: LineRule, rows: readonly TextRow[]): ImportedLine[] {
  const out: ImportedLine[] = [];

  if (rule.kind === 'ROW_REGEX') {
    const re = new RegExp(rule.pattern);
    for (const row of rows) {
      const m = re.exec(row.text);
      if (m === null) continue;
      const qty = Number(m[rule.qty]);
      if (!Number.isInteger(qty) || qty <= 0) continue;
      out.push({
        sku: (m[rule.sku] ?? '').trim(),
        description: (rule.description !== undefined ? m[rule.description] ?? '' : '').trim(),
        qty,
        amountPaise: rule.amount !== undefined ? money(m[rule.amount] ?? '') : null,
      });
    }
    return out;
  }

  if (rule.kind === 'NEAR') {
    const skuRe = new RegExp(rule.skuPattern);
    const rowRe = new RegExp(rule.rowPattern);
    const numbers = rows
      .map((row, i) => ({ i, m: rowRe.exec(row.text) }))
      .filter((r): r is { i: number; m: RegExpExecArray } => r.m !== null);
    const used = new Set<number>();

    // Words only, money columns dropped. A real Amazon invoice prints
    // "B0H2N7CLQ3 (" on one line, the amounts on the next, and "TF-GTK-067 )"
    // on the one after — the SKU is in the product name, never in a figure.
    const words = rows.map((r) => r.pieces
      .filter((piece) => /[A-Za-z]/.test(piece.text) && !/^(?:IGST|CGST|SGST|UTGST|CESS)$/i.test(piece.text.trim()))
      .map((piece) => piece.text).join(' ').replace(/\s+/g, ' ').trim());

    for (const [i, row] of rows.entries()) {
      const window = words.slice(i, i + (rule.within ?? 3) + 1).filter((w) => w !== '').join(' ');
      const sku = skuRe.exec(words[i] ?? '') ?? skuRe.exec(window);
      if (sku === null) continue;
      const near = numbers
        .filter((n) => !used.has(n.i) && Math.abs(n.i - i) <= (rule.within ?? 3))
        .sort((a, b) => Math.abs(a.i - i) - Math.abs(b.i - i))[0];
      if (near === undefined) continue;
      used.add(near.i);
      const qty = Number(near.m[1]);
      if (!Number.isInteger(qty) || qty <= 0) continue;
      out.push({
        sku: (sku[1] ?? '').trim(),
        description: (words[i] ?? row.text).slice(0, sku.index).replace(/[|\s]+$/, '').trim(),
        qty,
        amountPaise: money(near.m[2] ?? ''),
      });
    }
    return out;
  }

  const head = headerRow(rows, rule.header);
  if (head === null) return out;
  const cols = columns(head);
  const sku = cols.get(rule.sku);
  const qtyCol = cols.get(rule.qty);
  if (sku === undefined || qtyCol === undefined) return out;
  const amount = rule.amount !== undefined ? cols.get(rule.amount) : undefined;
  const description = rule.description !== undefined ? cols.get(rule.description) : undefined;

  for (const row of rows.slice(rows.indexOf(head) + 1)) {
    if (rule.stopAt !== undefined && row.text.includes(rule.stopAt)) break;
    const code = cell(row, sku.from, sku.to);
    const qty = Number(cell(row, qtyCol.from, qtyCol.to));
    if (code === '' || !Number.isInteger(qty) || qty <= 0) continue;
    out.push({
      sku: code,
      description: description ? cell(row, description.from, description.to) : '',
      qty,
      amountPaise: amount ? money(cell(row, amount.from, amount.to)) : null,
    });
  }
  return out;
}

/**
 * Every order in the file.
 *
 * One page is one order on a label file; an invoice that runs to two pages
 * repeats its order number, so orders carrying the same number are joined and
 * their lines added together. Pages that hold no order at all — a cover sheet,
 * a terms page — are skipped silently; a page that looks like an order but
 * cannot be read becomes a problem the owner is shown.
 */
export function extractOrders(text: PdfText, format: SalesFormat, dayOverride?: string): Extraction {
  const orders = new Map<string, ImportedOrder>();
  const problems: { page: number; why: string }[] = [];

  for (let page = 1; page <= text.pageCount; page += 1) {
    const rows = rowsOf(text, page);
    if (rows.length === 0) continue;
    const pageText = rows.map((r) => r.text).join('\n');
    if (!format.signatures.some((s) => pageText.includes(s))) continue;

    const orderId = field(format.orderId, rows, pageText);
    // A date chosen by the owner wins: a file may not carry one, and a day's
    // takings sometimes belong to the day they were entered.
    const rawDay = field(format.date, rows, pageText);
    const day = dayOverride ?? (rawDay === null ? null : readDay(rawDay, format.dateOrder));
    const lines = linesOfPage(format.lines, rows);

    if (orderId === null || day === null || lines.length === 0) {
      problems.push({
        page,
        why: orderId === null ? 'no order number found'
          : day === null ? 'no order date found'
            : 'no item rows found',
      });
      continue;
    }

    const found: ImportedOrder = {
      orderId: orderId.replace(/_\d+$/, ''),   // Meesho's sub-order suffix
      day,
      lines,
      totalPaise: format.total !== undefined ? money(field(format.total, rows, pageText) ?? '') : null,
      cashOnDelivery: format.cashOnDelivery !== undefined && field(format.cashOnDelivery, rows, pageText) !== null,
      page,
    };

    const prev = orders.get(found.orderId);
    orders.set(found.orderId, prev === undefined ? found : {
      ...prev,
      lines: [...prev.lines, ...found.lines],
      totalPaise: prev.totalPaise !== null && found.totalPaise !== null
        ? (BigInt(prev.totalPaise) + BigInt(found.totalPaise)).toString()
        : prev.totalPaise ?? found.totalPaise,
    });
  }

  return { orders: [...orders.values()], problems };
}
