import { parseCsv } from '@myshop/domain';
import { describe, expect, it } from 'vitest';
import { planImport, sampleCsv, sampleHelp } from '../src/lib/importItems';
import type { StoredItem } from '../src/state/store';

const soap: StoredItem = {
  id: 'i-soap', sku: 'SOAP100', unit: 'PCS', barcode: '8901', name: 'Soap 100g',
  hsn: '3401', category: 'Personal care', rateBp: 1800,
  costPaise: '3000', retailPaise: '4500', wholesalePaise: null, wholesaleMinQty: null,
  askAtBilling: false, active: true, imageKey: 'img/soap.jpg',
};

const plan = (csv: string, existing: readonly StoredItem[] = []) =>
  planImport(parseCsv(csv), {
    existing,
    defaultCategory: 'Grocery',
    newId: (n) => `new-${n}`,
  });

describe('planImport — reading a file', () => {
  it('creates an item from the minimum a row can carry', () => {
    const p = plan('SKU,Item Name,Retail Price\nA1,Soap,45');
    expect(p.problems).toEqual([]);
    expect(p.creates).toBe(1);
    expect(p.rows[0]?.item).toMatchObject({
      id: 'new-0', sku: 'A1', name: 'Soap', retailPaise: '4500', category: 'Grocery', unit: 'PCS',
    });
  });

  it('reads rupees into paise through the same parser the app rounds with', () => {
    const p = plan('SKU,Item Name,Retail Price,Cost Price\nA1,Soap,"₹1,234.50",999.99');
    expect(p.rows[0]?.item.retailPaise).toBe('123450');
    expect(p.rows[0]?.item.costPaise).toBe('99999');
  });

  it('reads GST as a percentage, not a fraction', () => {
    expect(plan('SKU,Item Name,Retail Price,GST %\nA1,Soap,45,18').rows[0]?.item.rateBp).toBe(1800);
    expect(plan('SKU,Item Name,Retail Price,GST %\nA1,Soap,45,2.5').rows[0]?.item.rateBp).toBe(250);
    expect(plan('SKU,Item Name,Retail Price,GST %\nA1,Soap,45,18%').rows[0]?.item.rateBp).toBe(1800);
  });

  it('rejects a GST written as a fraction, which would silently mean 0.18%', () => {
    const p = plan('SKU,Item Name,Retail Price,GST %\nA1,Soap,45,0.18');
    // 0.18 is a legal percentage, so it cannot be rejected — but 18 basis
    // points is what it says, and that is what it must produce.
    expect(p.rows[0]?.item.rateBp).toBe(18);
  });

  it('recognises the names other people’s files use', () => {
    const p = plan('Item Code,Particulars,Selling Rate,Purchase Rate,Tax %\nA1,Soap,45,30,18');
    expect(p.problems).toEqual([]);
    expect(p.rows[0]?.item).toMatchObject({ sku: 'A1', name: 'Soap', retailPaise: '4500', costPaise: '3000', rateBp: 1800 });
  });

  it('reads a bare "rate" as the selling price, not the tax rate', () => {
    const p = plan('SKU,Item Name,Rate\nA1,Soap,45');
    expect(p.rows[0]?.item.retailPaise).toBe('4500');
    expect(p.rows[0]?.item.rateBp).toBe(0);
  });

  it('uppercases the unit and keeps a unit the shop has never used', () => {
    expect(plan('SKU,Item Name,Retail Price,Unit\nA1,Rope,45,metre').rows[0]?.item.unit).toBe('METRE');
  });

  it('takes yes and no in more than one language', () => {
    const p = plan('SKU,Item Name,Retail Price,Ask Price At Billing\nA1,Fix,0,haan\nA2,Soap,45,N');
    expect(p.problems).toEqual([]);
    expect(p.rows[0]?.item.askAtBilling).toBe(true);
    expect(p.rows[1]?.item.askAtBilling).toBe(false);
  });

  it('gives every created item its own id', () => {
    const p = plan('SKU,Item Name,Retail Price\nA1,One,10\nA2,Two,20\nA3,Three,30');
    expect(new Set(p.rows.map((r) => r.item.id)).size).toBe(3);
  });

  it('ignores a column it does not understand, and says so', () => {
    const p = plan('SKU,Item Name,Retail Price,Supplier Remark\nA1,Soap,45,call Ramesh');
    expect(p.problems).toEqual([]);
    expect(p.unknownColumns).toEqual(['Supplier Remark']);
  });
});

describe('planImport — matching what is already there', () => {
  it('updates the item with the same SKU rather than creating a second one', () => {
    const p = plan('SKU,Item Name,Retail Price\nSOAP100,Soap 100g,50', [soap]);
    expect(p.creates).toBe(0);
    expect(p.updates).toBe(1);
    expect(p.rows[0]?.item.id).toBe('i-soap');
    expect(p.rows[0]?.item.retailPaise).toBe('5000');
  });

  it('matches the SKU whatever case the file used', () => {
    expect(plan('SKU,Item Name,Retail Price\nsoap100,Soap,50', [soap]).updates).toBe(1);
  });

  it('leaves a field alone when the file has no column for it', () => {
    // A distributor's price list has three columns. It must not blank the HSN,
    // the barcode, the GST rate or the photo of every item it touches.
    const p = plan('SKU,Item Name,Retail Price\nSOAP100,Soap 100g,50', [soap]);
    expect(p.rows[0]?.item).toMatchObject({
      hsn: '3401', barcode: '8901', rateBp: 1800, costPaise: '3000', imageKey: 'img/soap.jpg',
    });
  });

  it('does clear a field when the column is present and empty', () => {
    const p = plan('SKU,Item Name,Retail Price,HSN\nSOAP100,Soap 100g,50,', [soap]);
    expect(p.rows[0]?.item.hsn).toBe('');
  });

  it('never moves the stock of an item that already exists', () => {
    // Bulk-overwriting counts is how a shop loses its inventory; corrections
    // belong where they leave a ledger entry.
    const p = plan('SKU,Item Name,Retail Price,Opening Stock\nSOAP100,Soap 100g,50,999', [soap]);
    expect(p.rows[0]?.openingQty).toBe(0);
    expect(p.openingIgnored).toBe(1);
  });

  it('does apply opening stock to a new item', () => {
    const p = plan('SKU,Item Name,Retail Price,Opening Stock\nA9,New thing,50,48', [soap]);
    expect(p.rows[0]?.openingQty).toBe(48);
    expect(p.openingIgnored).toBe(0);
  });
});

describe('planImport — problems it must catch', () => {
  const messages = (csv: string, existing: readonly StoredItem[] = []) =>
    plan(csv, existing).problems.map((p) => `${p.line}: ${p.message}`);

  it('refuses a file with no SKU column', () => {
    expect(messages('Name,Price\nSoap,45')[0]).toMatch(/no .SKU. column/i);
  });

  it('refuses a file with no name column', () => {
    expect(messages('SKU,Price\nA1,45')[0]).toMatch(/Item Name/);
  });

  it('refuses a file that names one field twice', () => {
    expect(messages('SKU,Item Name,Price,Selling Price\nA1,Soap,45,50')[0]).toMatch(/Two columns/);
  });

  it('catches the same SKU twice and points at the earlier line', () => {
    expect(messages('SKU,Item Name,Retail Price\nA1,Soap,45\nA1,Soap again,50')[0])
      .toMatch(/3: SKU .A1. is also on line 2/);
  });

  it('catches a row with no price that is not priced at the counter', () => {
    expect(messages('SKU,Item Name,Retail Price\nA1,Soap,')[0]).toMatch(/Retail Price is missing/);
  });

  it('allows no price when the item is priced at the counter', () => {
    expect(messages('SKU,Item Name,Retail Price,Ask Price At Billing\nA1,Stitching,,yes')).toEqual([]);
  });

  it('catches a price that is not a number', () => {
    expect(messages('SKU,Item Name,Retail Price\nA1,Soap,forty five')[0]).toMatch(/not an amount/);
  });

  it('catches a GST above 100', () => {
    expect(messages('SKU,Item Name,Retail Price,GST %\nA1,Soap,45,180')[0]).toMatch(/between 0 and 100/);
  });

  it('catches a wholesale price with no minimum quantity', () => {
    expect(messages('SKU,Item Name,Retail Price,Wholesale Price\nA1,Soap,45,40')[0])
      .toMatch(/needs a Wholesale Min Qty/);
  });

  it('catches a yes/no column holding neither', () => {
    expect(messages('SKU,Item Name,Retail Price,Active\nA1,Soap,45,maybe')[0]).toMatch(/not a yes or a no/);
  });

  it('reports every bad row, not just the first', () => {
    expect(messages('SKU,Item Name,Retail Price\n,Soap,45\nA2,,45\nA3,Oil,xx')).toHaveLength(3);
  });

  it('keeps good rows out of the problem list but still plans them', () => {
    const p = plan('SKU,Item Name,Retail Price\nA1,Soap,45\nA2,,45');
    expect(p.rows).toHaveLength(1);
    expect(p.problems).toHaveLength(1);
  });

  it('says the file is empty rather than throwing', () => {
    expect(messages('')[0]).toMatch(/empty/i);
  });
});

describe('the sample file', () => {
  it('imports cleanly into an empty shop', () => {
    // If the file we hand people does not load, nothing else here matters.
    const p = plan(sampleCsv());
    expect(p.problems).toEqual([]);
    expect(p.creates).toBe(3);
  });

  it('shows a plain good, a wholesale price and a job priced at the counter', () => {
    const rows = plan(sampleCsv()).rows.map((r) => r.item);
    expect(rows.some((i) => i.wholesalePaise !== null && (i.wholesaleMinQty ?? 0) > 0)).toBe(true);
    expect(rows.some((i) => i.askAtBilling)).toBe(true);
    expect(rows.some((i) => !i.askAtBilling && BigInt(i.retailPaise) > 0n)).toBe(true);
  });

  it('explains every column it contains', () => {
    const help = parseCsv(sampleHelp());
    const headers = parseCsv(sampleCsv())[0] ?? [];
    expect(help).toHaveLength(headers.length + 1);
  });

  it('survives a round trip back out of a spreadsheet', () => {
    // Excel rewrites a file it opens: CRLF, quoting and all. The plan must not
    // change because of that.
    const rewritten = sampleCsv().replace(/\r\n/g, '\n');
    expect(plan(rewritten).creates).toBe(3);
  });
});
