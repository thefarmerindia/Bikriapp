/**
 * From a file the owner picked to a plan they can look at.
 *
 * Two doors, one preview. A PDF has to be recognised before it can be read; a
 * spreadsheet says what its columns are, so it only needs the marketplace's
 * name. Past that point the two are the same thing: a list of orders, and what
 * importing them would do.
 *
 * Neither file is kept. The orders it held are carried in memory only so that
 * mapping a SKU can re-plan without asking for the file again.
 */

import { parseCsv } from '@myshop/domain';
import { looksScanned, readPdfText } from '../pdf/text';
import { readXlsx } from '../xlsx';
import { BUILT_IN, detectFormat, extractOrders, type Detection, type ImportedOrder, type SalesFormat } from './format';
import { ordersFromGrid, type SheetColumns } from './sheet';
import { planImport, type ImportPlan } from '../../state/salesImport';
import type { AppState } from '../../state/store';

export interface Preview {
  readonly kind: 'PDF' | 'SHEET';
  /** Meesho, Amazon, Flipkart… null when a PDF was not recognised. */
  readonly marketplace: string | null;
  /** What the file was read as: a format's name, or the sheet's own columns. */
  readonly readAs: string | null;
  /** PDF only: which formats matched, and how sure. */
  readonly detection: Detection | null;
  /** Spreadsheet only: the heading found for each field, and any that are missing. */
  readonly columns: SheetColumns | null;
  readonly orders: readonly ImportedOrder[];
  readonly plan: ImportPlan | null;
  /** Pages in a PDF, rows in a sheet. */
  readonly size: number;
  /** Pages or rows that could not be read, and why. */
  readonly problems: readonly { readonly page: number; readonly why: string }[];
  /** Rows the file itself marks cancelled or returned. Sheets only. */
  readonly skipped: number;
  /** A PDF with no text in it: a scan or a photograph. */
  readonly scanned: boolean;
}

const EMPTY = {
  detection: null, columns: null, orders: [], plan: null, problems: [], skipped: 0, scanned: false,
} as const;

export async function previewPdf(
  bytes: Uint8Array, state: AppState, day?: string, formats: readonly SalesFormat[] = BUILT_IN,
): Promise<Preview> {
  const text = await readPdfText(bytes);
  const detection = detectFormat(text, formats);
  const scanned = looksScanned(text);

  if (detection.format === null) {
    return { ...EMPTY, kind: 'PDF', marketplace: null, readAs: null, detection, size: text.pageCount, scanned };
  }
  const { orders, problems } = extractOrders(text, detection.format, day);
  return {
    ...EMPTY,
    kind: 'PDF',
    marketplace: detection.format.marketplace,
    readAs: detection.format.name,
    detection,
    orders,
    plan: planImport(state, orders, detection.format.marketplace, detection.format.id),
    size: text.pageCount,
    problems,
    scanned,
  };
}

/** A CSV or Excel order report. The marketplace is named by the owner, not guessed. */
export async function previewSheet(
  file: { readonly name: string; readonly bytes: Uint8Array }, state: AppState, marketplace: string, day?: string,
): Promise<Preview> {
  const grid = /\.csv$|\.txt$/i.test(file.name)
    ? parseCsv(new TextDecoder().decode(file.bytes))
    : await readXlsx(file.bytes);

  const { orders, columns, problems, skipped } = ordersFromGrid(grid, day);
  return {
    ...EMPTY,
    kind: 'SHEET',
    marketplace,
    readAs: columns.missing.length > 0 ? null : Object.values(columns.labels).join(', '),
    columns,
    orders,
    plan: columns.missing.length > 0 ? null : planImport(state, orders, marketplace, 'sheet'),
    size: Math.max(0, grid.length - 1),
    problems,
    skipped,
  };
}

/**
 * Plan again after a SKU was mapped.
 *
 * From the orders already read: the file is gone, and re-reading it was never
 * the point — the shop changed, not the file.
 */
export function replan(preview: Preview, state: AppState): Preview {
  if (preview.marketplace === null) return preview;
  const formatId = preview.kind === 'SHEET' ? 'sheet' : preview.detection?.format?.id ?? 'sheet';
  return { ...preview, plan: planImport(state, preview.orders, preview.marketplace, formatId) };
}
