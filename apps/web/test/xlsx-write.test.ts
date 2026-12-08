import { describe, expect, it } from 'vitest';
import { readXlsx } from '../src/lib/xlsx';
import { writeXlsx } from '../src/lib/xlsxWrite';
import { referenceRows } from '../src/lib/marketplace/sheet';

describe('writing a spreadsheet', () => {
  it('comes back out of the app’s own reader, cell for cell', async () => {
    const rows = [['Order ID', 'SKU', 'Quantity'], ['A1', 'TF-GTK-009', '2'], ['A2', 'TF-GTK-017', '1']];
    expect(await readXlsx(await writeXlsx('Orders', rows))).toEqual(rows);
  });

  it('keeps text that would break the XML', async () => {
    const rows = [['Name'], ['Shears & "pruner" <small>'], ['₹ 1,234.50']];
    expect(await readXlsx(await writeXlsx('Odd', rows))).toEqual(rows);
  });

  it('writes the reference sheet the owner downloads', async () => {
    const back = await readXlsx(await writeXlsx('Reference', referenceRows()));
    expect(back[0]).toEqual(['Order ID', 'Order Date', 'SKU', 'Quantity', 'Amount', 'Product Name', 'Status']);
    expect(back[1]![2]).toBe('TF-GTK-009');
    expect(back.some((r) => r[0] === 'Column' && r[1] === 'Needed?')).toBe(true);
  });
});
