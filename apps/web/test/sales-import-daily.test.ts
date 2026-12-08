/**
 * A day of marketplace orders becoming one bill.
 *
 * The figures here are the ones an owner checks against the marketplace's own
 * screen: the day's total, the quantity per product, and that a second upload
 * of the same file adds nothing.
 */
import { describe, expect, it } from 'vitest';
import { balanceDrift, replayBalances } from '../src/state/balances';
import { activeInvoices, newOrgState, stockOf, upsertItem, type AppState, type StoredItem } from '../src/state/store';
import { balancesAt, cashflow, periodOf, startTracking } from '../src/state/money';
import {
  commitImport, importedOrderIds, matchItem, normaliseSku, planImport, rememberAlias,
} from '../src/state/salesImport';
import type { ImportedOrder } from '../src/lib/marketplace/format';

const WHO = { staffId: 'u1', staffName: 'Owner' };

const item = (id: string, sku: string): StoredItem => ({
  id, sku, unit: 'PCS', barcode: '', name: `Item ${sku}`, hsn: '820190', category: 'Garden',
  rateBp: 500, costPaise: '10000', retailPaise: '30000', wholesalePaise: null, wholesaleMinQty: null,
  askAtBilling: false, active: true, imageKey: null,
});

function shop(): AppState {
  let s = newOrgState('TheFarmer');
  s = upsertItem(s, item('i-009', 'TF-GTK-009'), 50, s.stockLocations[0]!.id);
  s = upsertItem(s, item('i-017', 'TF-GTK-017'), 50, s.stockLocations[0]!.id);
  return s;
}

const order = (over: Partial<ImportedOrder> & { sku: string; qty: number; total: string }): ImportedOrder => ({
  orderId: over.orderId ?? `ord-${over.sku}-${over.qty}`,
  day: over.day ?? '2026-09-21',
  page: 1,
  cashOnDelivery: false,
  totalPaise: over.total,
  lines: over.lines ?? [{ sku: over.sku, description: '', qty: over.qty, amountPaise: null }],
});

const plan = (s: AppState, orders: readonly ImportedOrder[]) => planImport(s, orders, 'Meesho', 'meesho-label');
const loc = (s: AppState) => s.stockLocations[0]!.id;

describe('planning an import', () => {
  it('adds a day’s orders into one line per product', () => {
    const p = plan(shop(), [
      order({ sku: 'TF-GTK-009', qty: 1, total: '27800', orderId: 'a' }),
      order({ sku: 'TF-GTK-009', qty: 2, total: '50000', orderId: 'b' }),
      order({ sku: 'TF-GTK-017', qty: 1, total: '19900', orderId: 'c' }),
    ]);
    expect(p.days).toHaveLength(1);
    expect(p.days[0]!.orders).toBe(3);
    expect(p.days[0]!.lines).toEqual([
      expect.objectContaining({ sku: 'TF-GTK-009', qty: 3, amountPaise: '77800' }),
      expect.objectContaining({ sku: 'TF-GTK-017', qty: 1, amountPaise: '19900' }),
    ]);
    expect(p.days[0]!.totalPaise).toBe('97700');
  });

  it('keeps each day apart when a file spans several', () => {
    const p = plan(shop(), [
      order({ sku: 'TF-GTK-009', qty: 1, total: '10000', orderId: 'a', day: '2026-09-19' }),
      order({ sku: 'TF-GTK-009', qty: 1, total: '10000', orderId: 'b', day: '2026-09-21' }),
    ]);
    expect(p.days.map((d) => d.day)).toEqual(['2026-09-19', '2026-09-21']);
  });

  it('matches a code that was typed with a stray full stop or in lower case', () => {
    expect(normaliseSku('TF-GTK-017.')).toBe('tf-gtk-017');
    expect(matchItem(shop(), 'Meesho', 'tf-gtk-017.')!.id).toBe('i-017');
  });

  it('holds back orders whose code it does not know, and names the code', () => {
    const p = plan(shop(), [
      order({ sku: 'TF-GTK-009', qty: 1, total: '10000', orderId: 'a' }),
      order({ sku: 'TF-NEW-001', qty: 2, total: '40000', orderId: 'b' }),
    ]);
    expect(p.waiting).toBe(1);
    expect(p.unmatched).toEqual([expect.objectContaining({ sku: 'TF-NEW-001', qty: 2, orders: 1 })]);
    expect(p.days[0]!.orders).toBe(1);
  });

  it('takes the code in once it is mapped, and remembers it next time', () => {
    const s = rememberAlias(shop(), 'Meesho', 'TF-NEW-001', 'i-009');
    const p = plan(s, [order({ sku: 'TF-NEW-001', qty: 2, total: '40000', orderId: 'b' })]);
    expect(p.unmatched).toEqual([]);
    expect(p.days[0]!.lines[0]).toEqual(expect.objectContaining({ itemId: 'i-009', qty: 2 }));
  });

  it('shares an order total across its lines by quantity, losing no paise', () => {
    const p = plan(shop(), [order({
      sku: '', qty: 0, total: '10000', orderId: 'a',
      lines: [
        { sku: 'TF-GTK-009', description: '', qty: 2, amountPaise: null },
        { sku: 'TF-GTK-017', description: '', qty: 1, amountPaise: null },
      ],
    })]);
    const amounts = p.days[0]!.lines.map((l) => BigInt(l.amountPaise));
    expect(amounts.reduce((n, a) => n + a, 0n)).toBe(10000n);
    // ₹100 over three units: 33.33 each, and the odd paisa to the first line.
    expect(amounts).toEqual([6667n, 3333n]);
  });
});

describe('making the day’s bill', () => {
  const orders = [
    order({ sku: 'TF-GTK-009', qty: 1, total: '27800', orderId: 'a' }),
    order({ sku: 'TF-GTK-009', qty: 2, total: '50000', orderId: 'b' }),
    order({ sku: 'TF-GTK-017', qty: 1, total: '19900', orderId: 'c' }),
  ];

  it('is one bill for the day, adding up to what the marketplace collected', () => {
    const s = shop();
    const out = commitImport(s, plan(s, orders), WHO);
    expect(out.invoices).toHaveLength(1);
    const bill = out.invoices[0]!;
    expect(bill.totalPaise).toBe('97700');
    expect(bill.tenders).toEqual([{ method: 'MARKETPLACE', amountPaise: '97700' }]);
    expect(bill.source).toEqual(expect.objectContaining({
      marketplace: 'Meesho', formatId: 'meesho-label', orderIds: ['a', 'b', 'c'],
    }));
    expect(activeInvoices(out.state)).toHaveLength(1);
  });

  it('is dated the day the customers ordered, not the day the file was opened', () => {
    const s = shop();
    const out = commitImport(s, plan(s, orders), WHO);
    expect(out.invoices[0]!.eventTime.slice(0, 10)).toBe('2026-09-21');
  });

  it('takes the stock down from this store’s pool', () => {
    const s = shop();
    const out = commitImport(s, plan(s, orders), WHO);
    expect(stockOf(out.state, loc(out.state), 'i-009')).toBe(47);
    expect(stockOf(out.state, loc(out.state), 'i-017')).toBe(49);
    expect(balanceDrift(out.state.balances, replayBalances(out.state))).toEqual([]);
  });

  it('puts the money in the bank, not in the drawer', () => {
    let s = shop();
    const started = startTracking(s, { cashPaise: 0n, bankPaise: 0n, staffName: 'Owner', at: '2026-09-01T00:00:00.000Z' });
    s = (started as { state: AppState }).state;
    s = commitImport(s, plan(s, orders), WHO).state;
    expect(balancesAt(s, s.currentStoreId)).toEqual({ CASH: 0n, BANK: 97700n });
    expect(cashflow(s, s.currentStoreId, periodOf('MONTH', '2026-09')).moneyIn.bankSales).toBe(97700n);
  });

  it('makes one bill per day when the file holds several', () => {
    const s = shop();
    const out = commitImport(s, plan(s, [
      order({ sku: 'TF-GTK-009', qty: 1, total: '10000', orderId: 'a', day: '2026-09-19' }),
      order({ sku: 'TF-GTK-009', qty: 1, total: '10000', orderId: 'b', day: '2026-09-21' }),
    ]), WHO);
    expect(out.invoices.map((i) => i.eventTime.slice(0, 10))).toEqual(['2026-09-19', '2026-09-21']);
  });

  it('splits an odd total across the quantity instead of losing a paisa', () => {
    const s = shop();
    // Three for ₹100.00 — 33.33, 33.33, 33.34.
    const out = commitImport(s, plan(s, [order({ sku: 'TF-GTK-009', qty: 3, total: '10000', orderId: 'a' })]), WHO);
    expect(out.invoices[0]!.totalPaise).toBe('10000');
    expect(out.invoices[0]!.lines.reduce((n, l) => n + l.qty, 0)).toBe(3);
  });
});

describe('uploading the same file twice', () => {
  const orders = [order({ sku: 'TF-GTK-009', qty: 1, total: '27800', orderId: 'a' })];

  it('adds nothing the second time', () => {
    const s = shop();
    const first = commitImport(s, plan(s, orders), WHO);
    const again = plan(first.state, orders);
    expect(again.alreadyImported).toBe(1);
    expect(again.days).toEqual([]);
    expect(commitImport(first.state, again, WHO).invoices).toEqual([]);
    expect(activeInvoices(first.state)).toHaveLength(1);
  });

  it('takes in only what is new when a later file repeats yesterday', () => {
    const s = shop();
    const first = commitImport(s, plan(s, orders), WHO);
    const second = plan(first.state, [...orders, order({ sku: 'TF-GTK-017', qty: 1, total: '19900', orderId: 'b' })]);
    expect(second.alreadyImported).toBe(1);
    expect(second.days[0]!.orderIds).toEqual(['b']);
    expect(importedOrderIds(commitImport(first.state, second, WHO).state, 'Meesho')).toEqual(new Set(['a', 'b']));
  });
});

describe('from the file to the bill', () => {
  it('reads a Meesho PDF and makes one bill for the day', async () => {
    const { previewPdf } = await import('../src/lib/marketplace/pipeline');
    const { makePdf } = await import('./fixtures/pdfBytes');
    const { meeshoPage } = await import('./fixtures/marketplacePages');

    const s = shop();
    const bytes = makePdf([
      meeshoPage({ sku: 'TF-GTK-009', qty: 1, orderId: 'A1', orderDate: '21.09.2026', total: '278.00' }),
      meeshoPage({ sku: 'TF-GTK-017', qty: 2, orderId: 'A2', orderDate: '21.09.2026', total: '400.00' }),
    ]);

    const preview = await previewPdf(bytes, s);
    expect(preview.detection.format?.marketplace).toBe('Meesho');
    expect(preview.scanned).toBe(false);
    expect(preview.plan!.days[0]!.totalPaise).toBe('67800');

    const out = commitImport(s, preview.plan!, WHO);
    expect(out.invoices).toHaveLength(1);
    expect(out.invoices[0]!.totalPaise).toBe('67800');
    expect(stockOf(out.state, loc(out.state), 'i-017')).toBe(48);
  });

  it('says a file it cannot recognise is not recognised, and plans nothing', async () => {
    const { previewPdf } = await import('../src/lib/marketplace/pipeline');
    const { makePdf } = await import('./fixtures/pdfBytes');
    const preview = await previewPdf(makePdf([[{ x: 20, y: 40, text: 'Some other portal payout' }]]), shop());
    expect(preview.detection.format).toBeNull();
    expect(preview.plan).toBeNull();
  });

  it('names a scanned PDF as a scan rather than showing an empty import', async () => {
    const { previewPdf } = await import('../src/lib/marketplace/pipeline');
    const { makePdf } = await import('./fixtures/pdfBytes');
    const preview = await previewPdf(makePdf([[]]), shop());
    expect(preview.scanned).toBe(true);
  });
});
