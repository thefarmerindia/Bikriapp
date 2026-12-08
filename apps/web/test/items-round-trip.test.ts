/**
 * What comes out of the item list goes back into it.
 *
 * The export exists so a shop can fix a column of prices in Excel and load the
 * file back, so the only thing worth testing is the loop: download, read it as
 * the importer reads it, and land on the same catalogue. If the two formats
 * ever drift, a shop fills in a file the importer no longer understands — and
 * it will not find out until the morning it tries.
 */
import { describe, expect, it } from 'vitest';
import { itemsToRows, planImport, sampleRows } from '../src/lib/importItems';
import { readXlsx } from '../src/lib/xlsx';
import { writeXlsx } from '../src/lib/xlsxWrite';
import {
  newOrgState, stockOf, upsertItem, type AppState, type StoredItem,
} from '../src/state/store';

const item = (over: Partial<StoredItem> = {}): StoredItem => ({
  id: 'atta', sku: 'ATTA5', unit: 'KG', barcode: '8901234567890', name: 'Aashirvaad Atta 5kg',
  hsn: '1101', category: 'Grocery', rateBp: 500, costPaise: '24050', retailPaise: '30000',
  wholesalePaise: '28500', wholesaleMinQty: 10, askAtBilling: false, active: true, imageKey: null,
  ...over,
});

function shop(items: readonly StoredItem[]): AppState {
  let s = newOrgState('Sharma General Store');
  const at = s.stockLocations[0]!.id;
  items.forEach((i, n) => { s = upsertItem(s, i, (n + 1) * 7, at); });
  return s;
}

const exported = (s: AppState) => itemsToRows(
  s.items.map((i) => ({ item: i, stock: stockOf(s, s.stockLocations[0]!.id, i.id) })),
);

describe('the catalogue as a spreadsheet', () => {
  it('uses the very headers the sample does', () => {
    expect(exported(shop([item()]))[0]).toEqual(sampleRows()[0]);
  });

  it('reads back as no change at all', () => {
    const s = shop([item(), item({ id: 'salt', sku: 'SALT1', name: 'Tata Salt 1kg', wholesalePaise: null, wholesaleMinQty: null })]);
    const plan = planImport(exported(s), { existing: s.items });
    expect(plan.problems).toEqual([]);
    expect(plan.creates).toBe(0);
    expect(plan.updates).toBe(2);
    const back = plan.rows.map((r) => r.item);
    expect(back.map((i) => i.sku).sort()).toEqual(['ATTA5', 'SALT1']);
    const atta = back.find((i) => i.sku === 'ATTA5')!;
    const was = s.items.find((i) => i.sku === 'ATTA5')!;
    expect(atta.name).toBe(was.name);
    expect(atta.costPaise).toBe(was.costPaise);
    expect(atta.retailPaise).toBe(was.retailPaise);
    expect(atta.wholesalePaise).toBe(was.wholesalePaise);
    expect(atta.wholesaleMinQty).toBe(was.wholesaleMinQty);
    expect(atta.rateBp).toBe(was.rateBp);
    expect(atta.barcode).toBe(was.barcode);
    expect(atta.hsn).toBe(was.hsn);
    expect(atta.unit).toBe(was.unit);
  });

  it('keeps the paise, which is the whole reason for two decimals', () => {
    const s = shop([item({ costPaise: '24050', retailPaise: '30099' })]);
    const row = exported(s)[1]!;
    expect(row).toContain('240.50');
    expect(row).toContain('300.99');
    const plan = planImport(exported(s), { existing: s.items });
    expect(plan.rows[0]!.item.costPaise).toBe('24050');
    expect(plan.rows[0]!.item.retailPaise).toBe('30099');
  });

  it('carries an item billed at the counter, and a switched-off one', () => {
    const s = shop([
      item({ id: 'fit', sku: 'FIT', name: 'Stitching', askAtBilling: true, retailPaise: '0' }),
      item({ id: 'old', sku: 'OLD', name: 'Discontinued', active: false }),
    ]);
    const plan = planImport(exported(s), { existing: s.items });
    expect(plan.problems).toEqual([]);
    expect(plan.rows.find((r) => r.item.sku === 'FIT')!.item.askAtBilling).toBe(true);
    expect(plan.rows.find((r) => r.item.sku === 'OLD')!.item.active).toBe(false);
  });

  it('survives the trip through a real workbook', async () => {
    const s = shop([item()]);
    const grid = await readXlsx(await writeXlsx('Items', exported(s)));
    const plan = planImport(grid, { existing: s.items });
    expect(plan.problems).toEqual([]);
    expect(plan.rows[0]!.item.name).toBe('Aashirvaad Atta 5kg');
  });

  it('puts the stock on hand in the opening column, which an existing item ignores', () => {
    const s = shop([item()]);
    // 7 on the shelf — the number a second store loading this file wants as its
    // opening figure, and the number this shop's own importer will not act on.
    expect(exported(s)[1]).toContain('7');
    const plan = planImport(exported(s), { existing: s.items });
    expect(plan.rows[0]!.openingQty).toBe(0);
  });
});
