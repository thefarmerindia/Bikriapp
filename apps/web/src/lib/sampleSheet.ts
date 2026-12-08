import { downloadBytes, downloadText } from './bill';
import {
  itemsCsv, itemsToRows, sampleCsv, sampleHelp, sampleHelpRows, sampleRows, type ItemExport,
} from './importItems';
import { canWriteXlsx, writeXlsx } from './xlsxWrite';

/**
 * The two files a shop starts an import from.
 *
 * Kept out of the import sheet because they are now offered from two places —
 * the sheet, and the item list itself, where somebody with an empty catalogue
 * is looking. One copy, or the two would drift and a shop would fill in a
 * sample the importer no longer reads.
 *
 * A real workbook where the device can write one: a shop asked for the file
 * "in Excel", and a .csv named sample is not that. CSV is still the right
 * fallback on a browser that cannot deflate.
 */
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export async function downloadSampleItems(channels: readonly string[]): Promise<void> {
  if (canWriteXlsx()) {
    downloadBytes('bikriapp-sample-items.xlsx', await writeXlsx('Items', sampleRows(channels)), XLSX);
    return;
  }
  downloadText('bikriapp-sample-items.csv', sampleCsv(channels), 'text/csv;charset=utf-8');
}

export async function downloadColumnGuide(channels: readonly string[]): Promise<void> {
  if (canWriteXlsx()) {
    downloadBytes('bikriapp-column-guide.xlsx', await writeXlsx('Columns', sampleHelpRows(channels)), XLSX);
    return;
  }
  downloadText('bikriapp-column-guide.csv', sampleHelp(channels), 'text/csv;charset=utf-8');
}

/**
 * This shop's catalogue, in the file this shop uploads.
 *
 * The sample is for a shop with nothing yet; every other shop wants its own
 * items back — to fix a column of prices in Excel, to hand the list to a second
 * store, or to keep a copy that is not in one browser. Same headers either way,
 * so what comes out goes back in.
 */
export async function downloadItemsSheet(
  rows: readonly ItemExport[], channels: readonly string[],
): Promise<void> {
  const name = `bikriapp-items-${new Date().toISOString().slice(0, 10)}`;
  if (canWriteXlsx()) {
    downloadBytes(`${name}.xlsx`, await writeXlsx('Items', itemsToRows(rows, channels)), XLSX);
    return;
  }
  downloadText(`${name}.csv`, itemsCsv(rows, channels), 'text/csv;charset=utf-8');
}
