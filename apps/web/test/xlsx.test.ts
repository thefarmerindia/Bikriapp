import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { canReadXlsx, readXlsx } from '../src/lib/xlsx';

// Fail loudly rather than skip: a silently skipped reader test is how a broken
// reader ships. Every browser we support has this; so does Node 20.20+.
if (!canReadXlsx()) {
  throw new Error('this runtime has no DecompressionStream("deflate-raw"); use Node 20.20 or newer');
}

const load = (name: string): Uint8Array =>
  new Uint8Array(readFileSync(resolve(__dirname, 'fixtures', name)));

describe('readXlsx — a real file from openpyxl', () => {
  it('reads the header and the rows', async () => {
    const grid = await readXlsx(load('items.xlsx'));
    expect(grid[0]).toEqual(['SKU', 'Item Name', 'Category', 'Retail Price (₹)', 'Cost', 'GST %']);
    expect(grid[1]).toEqual(['A1', 'Soap, 100g', 'Grocery', '45.5', '30', '18']);
  });

  it('reads Devanagari, and keeps an empty cell in its own column', async () => {
    const grid = await readXlsx(load('items.xlsx'));
    // Category is blank on this row. A sheet omits empty cells entirely, so a
    // reader that just appends values shifts price into the category column.
    expect(grid[2]).toEqual(['A2', 'साबुन', '', '120', '90', '5']);
  });

  it('joins a name whose first word is bold', async () => {
    const grid = await readXlsx(load('items.xlsx'));
    expect(grid[3]?.[1]).toBe('Hair Oil 200ml');
  });

  it('reads the sheet the workbook lists first, not the one the zip lists first', async () => {
    const grid = await readXlsx(load('items.xlsx'));
    expect(grid[0]?.[0]).not.toBe('this sheet must not be read');
  });
});

describe('readXlsx — a shared-strings file', () => {
  it('resolves shared string indexes', async () => {
    const grid = await readXlsx(load('shared.xlsx'));
    expect(grid[0]).toEqual(['SKU', 'Item Name', '', 'Price']);
    expect(grid[1]).toEqual(['Soap, 100g', 'Hair Oil 200ml', '', '45.5']);
  });

  it('joins the runs of a rich-text shared string as ONE entry', async () => {
    // Counting <r> elements instead of <si> shifts every later string by one,
    // so this also proves the indexes after it still line up.
    const grid = await readXlsx(load('shared.xlsx'));
    expect(grid[1]?.[1]).toBe('Hair Oil 200ml');
    expect(grid[2]?.[0]).toBe('Grocery');
  });

  it('follows the relationship rather than guessing sheet1.xml', async () => {
    const grid = await readXlsx(load('shared.xlsx'));
    expect(grid.flat()).not.toContain('WRONG SHEET');
  });

  it('reads an entry that was stored rather than deflated', async () => {
    // [Content_Types].xml is ZIP_STORED in this fixture; the directory walk
    // must not choke on a method it does not need to inflate.
    await expect(readXlsx(load('shared.xlsx'))).resolves.toBeTruthy();
  });
});

describe('readXlsx — files it should refuse', () => {
  it('refuses something that is not a zip', async () => {
    await expect(readXlsx(new TextEncoder().encode('sku,name\nA1,Soap')))
      .rejects.toThrow(/not a zip/i);
  });

  it('refuses a zip that is not a workbook', async () => {
    // Truncating the tail destroys the end-of-central-directory record.
    await expect(readXlsx(load('shared.xlsx').subarray(0, 200))).rejects.toThrow();
  });
});
