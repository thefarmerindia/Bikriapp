/**
 * Reading a marketplace order report — CSV or Excel.
 *
 * The point of this door is that it does not guess at a layout: it finds a
 * column by whatever the marketplace calls it. These are the names the three
 * real reports use, plus the plain ones the reference sheet hands out.
 */
import { describe, expect, it } from 'vitest';
import { toCsv, parseCsv } from '@myshop/domain';
import { columnsOf, ordersFromGrid, readSheetDay, readSheetMoney, referenceRows } from '../src/lib/marketplace/sheet';
import { writeXlsx } from '../src/lib/xlsxWrite';
import { previewSheet } from '../src/lib/marketplace/pipeline';
import { commitImport } from '../src/state/salesImport';
import { newOrgState, stockOf, upsertItem, type AppState, type StoredItem } from '../src/state/store';

const item = (id: string, sku: string): StoredItem => ({
  id, sku, unit: 'PCS', barcode: '', name: `Item ${sku}`, hsn: '820190', category: 'Garden',
  rateBp: 500, costPaise: '10000', retailPaise: '30000', wholesalePaise: null, wholesaleMinQty: null,
  askAtBilling: false, active: true, imageKey: null,
});

function shop(): AppState {
  let s = newOrgState('TheFarmer');
  s = upsertItem(s, item('i-009', 'TF-GTK-009'), 50, s.stockLocations[0]!.id);
  s = upsertItem(s, item('i-066', 'TF-GTK-066'), 50, s.stockLocations[0]!.id);
  return s;
}

describe('finding the columns, whatever they are called', () => {
  it('reads Meesho’s own headings', () => {
    const c = columnsOf(['Sub Order No', 'Order Date', 'SKU', 'Quantity', 'Supplier Discounted Price (Incl GST and Commision)', 'Reason for Credit Entry']);
    expect(c.missing).toEqual([]);
    expect(c.labels.orderId).toBe('Sub Order No');
    expect(c.labels.qty).toBe('Quantity');
    expect(c.labels.status).toBe('Reason for Credit Entry');
  });

  it('reads Amazon’s', () => {
    const c = columnsOf(['amazon-order-id', 'purchase-date', 'sku', 'quantity-purchased', 'item-price']);
    expect(c.missing).toEqual([]);
    expect(c.labels.orderId).toBe('amazon-order-id');
    expect(c.labels.qty).toBe('quantity-purchased');
    expect(c.labels.amount).toBe('item-price');
  });

  it('reads Flipkart’s', () => {
    const c = columnsOf(['Order Item ID', 'Ordered On', 'SKU', 'Quantity', 'Final Selling Price', 'Order Status']);
    expect(c.missing).toEqual([]);
    expect(c.labels.orderId).toBe('Order Item ID');
    expect(c.labels.day).toBe('Ordered On');
  });

  it('names what is missing rather than failing quietly', () => {
    const c = columnsOf(['Some Column', 'SKU', 'Quantity']);
    expect(c.missing).toEqual(['orderId', 'day']);
  });
});

describe('reading the values', () => {
  it('reads a date however it is written', () => {
    expect(readSheetDay('2026-09-21')).toBe('2026-09-21');
    expect(readSheetDay('2026-09-21 15:46:00')).toBe('2026-09-21');
    expect(readSheetDay('21-09-2026')).toBe('2026-09-21');
    expect(readSheetDay('21.09.2026')).toBe('2026-09-21');
    expect(readSheetDay('21/09/26')).toBe('2026-09-21');
    expect(readSheetDay('21 Sep 2026')).toBe('2026-09-21');
    expect(readSheetDay('Sep 21, 2026')).toBe('2026-09-21');
    // Excel keeps a date as days since 1899-12-30.
    expect(readSheetDay('46286')).toBe('2026-09-21');
    expect(readSheetDay('whenever')).toBeNull();
  });

  it('reads an amount with a rupee sign or commas', () => {
    expect(readSheetMoney('₹1,234.50')).toBe('123450');
    expect(readSheetMoney('Rs. 278')).toBe('27800');
    expect(readSheetMoney('379.00')).toBe('37900');
    expect(readSheetMoney('-50.00')).toBe('-5000');
    expect(readSheetMoney('n/a')).toBeNull();
  });
});

describe('turning rows into orders', () => {
  const grid = [
    ['Sub Order No', 'Order Date', 'SKU', 'Quantity', 'Supplier Discounted Price', 'Reason for Credit Entry'],
    ['A1', '21-09-2026', 'TF-GTK-009', '1', '278.00', 'Delivered'],
    ['A2', '21-09-2026', 'TF-GTK-066', '2', '428.00', 'Delivered'],
    ['A3', '20-09-2026', 'TF-GTK-009', '1', '278.00', 'Cancelled'],
    ['A4', '', 'TF-GTK-009', '1', '278.00', 'Delivered'],
  ];

  it('keeps the real ones, skips the cancelled one, reports the broken one', () => {
    const out = ordersFromGrid(grid);
    expect(out.orders.map((o) => o.orderId)).toEqual(['A1', 'A2']);
    expect(out.skipped).toBe(1);
    expect(out.problems).toEqual([{ page: 5, why: 'no date it could read' }]);
    expect(out.orders[1]).toEqual(expect.objectContaining({ day: '2026-09-21', totalPaise: '42800' }));
  });

  it('joins two rows that share an order number into one order of two products', () => {
    const out = ordersFromGrid([
      grid[0]!,
      ['B1', '21-09-2026', 'TF-GTK-009', '1', '278.00', 'Delivered'],
      ['B1', '21-09-2026', 'TF-GTK-066', '1', '214.00', 'Delivered'],
    ]);
    expect(out.orders).toHaveLength(1);
    expect(out.orders[0]!.lines.map((l) => l.sku)).toEqual(['TF-GTK-009', 'TF-GTK-066']);
    expect(out.orders[0]!.totalPaise).toBe('49200');
  });
});

describe('the whole way, from a file to a bill', () => {
  const rows = [
    ['Order ID', 'Order Date', 'SKU', 'Quantity', 'Amount'],
    ['C1', '21-09-2026', 'TF-GTK-009', '1', '278.00'],
    ['C2', '21-09-2026', 'TF-GTK-066', '3', '642.00'],
  ];

  it('reads a CSV and makes the day’s bill', async () => {
    const s = shop();
    const bytes = new TextEncoder().encode(toCsv(rows));
    const preview = await previewSheet({ name: 'orders.csv', bytes }, s, 'Meesho');
    expect(preview.plan!.days[0]!.totalPaise).toBe('92000');

    const out = commitImport(s, preview.plan!, { staffId: 'u', staffName: 'Owner' });
    expect(out.invoices[0]!.totalPaise).toBe('92000');
    expect(out.invoices[0]!.tenders[0]!.method).toBe('MARKETPLACE');
    expect(stockOf(out.state, out.state.stockLocations[0]!.id, 'i-066')).toBe(47);
  });

  it('reads an Excel file the same way', async () => {
    const s = shop();
    const preview = await previewSheet({ name: 'orders.xlsx', bytes: await writeXlsx('Orders', rows) }, s, 'Amazon');
    expect(preview.marketplace).toBe('Amazon');
    expect(preview.plan!.days[0]!.orders).toBe(2);
    expect(preview.plan!.days[0]!.totalPaise).toBe('92000');
  });

  it('will not take the same orders in twice, whichever door they came through', async () => {
    const s = shop();
    const first = await previewSheet({ name: 'orders.csv', bytes: new TextEncoder().encode(toCsv(rows)) }, s, 'Meesho');
    const after = commitImport(s, first.plan!, { staffId: 'u', staffName: 'Owner' }).state;
    const again = await previewSheet({ name: 'orders.xlsx', bytes: await writeXlsx('Orders', rows) }, after, 'Meesho');
    expect(again.plan!.alreadyImported).toBe(2);
    expect(again.plan!.days).toEqual([]);
  });
});

describe('the reference sheet', () => {
  it('is a file the app itself can read back as orders', async () => {
    // Whatever the reference tells a shop to do must work when they do it.
    const [header, ...examples] = referenceRows();
    const grid = [header!, ...examples.slice(0, 3)];
    const out = ordersFromGrid(parseCsv(toCsv(grid)));
    expect(out.columns.missing).toEqual([]);
    // Two sales — the third example is deliberately marked Cancelled, to show
    // what happens to one, and is skipped exactly as the notes say it will be.
    expect(out.orders).toHaveLength(2);
    expect(out.skipped).toBe(1);
    expect(out.orders[0]!.lines[0]).toEqual(expect.objectContaining({ sku: 'TF-GTK-009', qty: 1 }));
  });
});

describe('choosing the date the sales belong to', () => {
  const noDates = [
    ['Order ID', 'SKU', 'Quantity', 'Amount'],
    ['D1', 'TF-GTK-009', '1', '278.00'],
    ['D2', 'TF-GTK-066', '1', '214.00'],
  ];

  it('reads a report with no date column at all, once a date is given', async () => {
    const s = shop();
    const bytes = new TextEncoder().encode(toCsv(noDates));

    const without = await previewSheet({ name: 'orders.csv', bytes }, s, 'Meesho');
    expect(without.columns!.missing).toEqual(['day']);
    expect(without.plan).toBeNull();

    const withDay = await previewSheet({ name: 'orders.csv', bytes }, s, 'Meesho', '2026-09-22');
    expect(withDay.columns!.missing).toEqual([]);
    expect(withDay.plan!.days).toHaveLength(1);
    expect(withDay.plan!.days[0]!.day).toBe('2026-09-22');
  });

  it('puts a file spanning several days onto one chosen day', async () => {
    const s = shop();
    const spread = [
      ['Order ID', 'Order Date', 'SKU', 'Quantity', 'Amount'],
      ['E1', '19-09-2026', 'TF-GTK-009', '1', '278.00'],
      ['E2', '21-09-2026', 'TF-GTK-066', '1', '214.00'],
    ];
    const bytes = new TextEncoder().encode(toCsv(spread));

    const asFiled = await previewSheet({ name: 'orders.csv', bytes }, s, 'Meesho');
    expect(asFiled.plan!.days.map((d) => d.day)).toEqual(['2026-09-19', '2026-09-21']);

    const onOneDay = await previewSheet({ name: 'orders.csv', bytes }, s, 'Meesho', '2026-09-22');
    expect(onOneDay.plan!.days.map((d) => d.day)).toEqual(['2026-09-22']);
    expect(onOneDay.plan!.days[0]!.orders).toBe(2);

    const out = commitImport(s, onOneDay.plan!, { staffId: 'u', staffName: 'Owner' });
    expect(out.invoices).toHaveLength(1);
    expect(out.invoices[0]!.eventTime.slice(0, 10)).toBe('2026-09-22');
  });

  it('still refuses the same orders under a different date', async () => {
    const s = shop();
    const bytes = new TextEncoder().encode(toCsv(noDates));
    const first = await previewSheet({ name: 'orders.csv', bytes }, s, 'Meesho', '2026-09-22');
    const after = commitImport(s, first.plan!, { staffId: 'u', staffName: 'Owner' }).state;
    const again = await previewSheet({ name: 'orders.csv', bytes }, after, 'Meesho', '2026-09-23');
    expect(again.plan!.alreadyImported).toBe(2);
    expect(again.plan!.days).toEqual([]);
  });
});
