/**
 * CSV, read and written.
 *
 * A shopkeeper's catalogue arrives as a file somebody else made — exported from
 * Tally, typed in Excel, mailed by a distributor. So the reader is deliberately
 * forgiving about the things that vary between those tools (delimiter, line
 * ending, byte-order mark) and strict about nothing, because a parse error here
 * reads to the owner as "the app rejected my file".
 *
 * The writer is the opposite: exact, and defensive about the one thing a
 * spreadsheet does that a text format does not — executing what it reads.
 */

/** What separates the cells. Excel picks one by locale; we detect it instead. */
export type Delimiter = ',' | ';' | '\t' | '|';

const CANDIDATES: readonly Delimiter[] = [',', ';', '\t', '|'];

/**
 * Guess the delimiter from the first line that is outside quotes.
 *
 * Counting over the whole file would be swayed by commas inside item names
 * ("Soap, 100g"); the header row is the honest sample because header text
 * rarely contains punctuation.
 */
export function sniffDelimiter(text: string): Delimiter {
  let line = '';
  let quoted = false;
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === '\n' || ch === '\r')) break;
    line += ch;
  }

  let best: Delimiter = ',';
  let bestCount = 0;
  for (const d of CANDIDATES) {
    const count = line.split(d).length - 1;
    if (count > bestCount) { best = d; bestCount = count; }
  }
  return best;
}

/**
 * Read CSV text into a grid of cells.
 *
 * Handles quoted fields, `""` as an escaped quote, embedded newlines and commas,
 * CRLF/CR/LF, and a leading byte-order mark (Excel writes one, and it otherwise
 * becomes part of the first header — a header match that silently fails).
 *
 * Rows are NOT padded to equal length; a short row is short, and the caller
 * decides whether that is a problem.
 */
export function parseCsv(text: string, delimiter?: Delimiter): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (src === '') return [];
  const d = delimiter ?? sniffDelimiter(src);

  const grid: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let i = 0;

  const endField = () => { row.push(field); field = ''; };
  const endRow = () => { endField(); grid.push(row); row = []; };

  while (i < src.length) {
    const ch = src[i]!;

    if (quoted) {
      if (ch === '"') {
        // A doubled quote is one literal quote; a lone one closes the field.
        if (src[i + 1] === '"') { field += '"'; i += 2; continue; }
        quoted = false; i += 1; continue;
      }
      field += ch; i += 1; continue;
    }

    if (ch === '"' && field === '') { quoted = true; i += 1; continue; }
    if (ch === d) { endField(); i += 1; continue; }
    if (ch === '\r') { endRow(); i += src[i + 1] === '\n' ? 2 : 1; continue; }
    if (ch === '\n') { endRow(); i += 1; continue; }

    field += ch; i += 1;
  }

  // A file ending in a newline has already closed its last row; anything left
  // in hand is a real final row that simply had no terminator.
  if (field !== '' || row.length > 0) endRow();

  return grid;
}

/**
 * Cells that a spreadsheet would run rather than show.
 *
 * Excel, LibreOffice and Sheets all treat a leading `=`, `+`, `@` or tab as the
 * start of a formula, so an item named `=HYPERLINK(...)` becomes live code in
 * whoever opens the export. Prefixing an apostrophe forces it back to text.
 *
 * A leading `-` is deliberately NOT escaped when the rest is a plain number:
 * every negative amount in a P&L starts that way, and quoting them as text
 * would break the sums the file exists to make possible.
 */
function neutralise(value: string): string {
  if (/^[=+@\t\r]/.test(value)) return `'${value}`;
  if (/^-/.test(value) && !/^-\d+(\.\d+)?$/.test(value)) return `'${value}`;
  return value;
}

/** Quote a single cell only when it would otherwise be misread. */
export function csvCell(value: string): string {
  const safe = neutralise(value);
  return /[",\n\r]|^\s|\s$/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/**
 * Write a grid as CSV.
 *
 * CRLF and a UTF-8 BOM, both because Excel wants them: without the BOM it reads
 * the file in the system codepage and a rupee sign or a Devanagari name comes
 * out as mojibake.
 */
export function toCsv(rows: readonly (readonly string[])[]): string {
  return `﻿${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

/* --------------------------------------------------------------- headers -- */

/**
 * Reduce a header to something that survives a human typing it: case, spaces,
 * punctuation and a trailing unit hint all stop mattering, so `Retail Price`,
 * `retail_price` and `RETAIL PRICE (₹)` are one column.
 */
export function normaliseHeader(text: string): string {
  return text
    .replace(/\(.*?\)/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export interface Table {
  /** Headers exactly as the file spelled them, in file order. */
  readonly headers: readonly string[];
  /** One record per data row, keyed by normalised header. */
  readonly rows: readonly Readonly<Record<string, string>>[];
  /** File line number of each row, for error messages people can act on. */
  readonly lineOf: readonly number[];
}

/**
 * Turn a grid into header-keyed records.
 *
 * Blank rows are dropped rather than reported: a spreadsheet saved after
 * someone deleted a row leaves them behind by the dozen, and complaining about
 * them would make every real file look broken.
 */
export function tableOf(grid: readonly (readonly string[])[]): Table {
  const first = grid.findIndex((r) => r.some((c) => c.trim() !== ''));
  if (first === -1) return { headers: [], rows: [], lineOf: [] };

  const headers = (grid[first] ?? []).map((h) => h.trim());
  const keys = headers.map(normaliseHeader);

  const rows: Record<string, string>[] = [];
  const lineOf: number[] = [];

  for (let r = first + 1; r < grid.length; r += 1) {
    const cells = grid[r] ?? [];
    if (!cells.some((c) => c.trim() !== '')) continue;

    const record: Record<string, string> = {};
    keys.forEach((key, c) => {
      if (key !== '') record[key] = (cells[c] ?? '').trim();
    });
    rows.push(record);
    lineOf.push(r + 1);
  }

  return { headers, rows, lineOf };
}
