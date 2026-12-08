import { describe, expect, it } from 'vitest';
import { readPdfText } from '../src/lib/pdf/text';
import { BUILT_IN, detectFormat, extractOrders, readDay, type SalesFormat } from '../src/lib/marketplace/format';
import { makePdf } from './fixtures/pdfBytes';
import {
  amazonPage, amazonPageWithSplitSku, flipkartPage, meeshoPage, meeshoPageWithWrappedAddress, type Order,
} from './fixtures/marketplacePages';

const of = (id: string): SalesFormat => BUILT_IN.find((f) => f.id === id)!;
const read = async (pages: ReturnType<typeof meeshoPage>[]) => readPdfText(makePdf(pages));

const meesho: Order = { sku: 'TF-GTK-009', qty: 1, orderId: '333645915538767105', orderDate: '21.09.2026', total: '278.00' };
const flipkart: Order = { sku: 'TF-GTK-066', qty: 1, orderId: 'OD338684113222924100', orderDate: '21-09-2026', total: '214.00' };
const amazon = { sku: 'TF-GTK-027', qty: 1, orderId: '171-9780347-6317138', orderDate: '21.09.2026', total: '379.00', unitPrice: '360.95', tax: '18.05' };

describe('recognising the marketplace', () => {
  it('knows a Meesho label, a Flipkart label and an Amazon invoice apart', async () => {
    for (const [pages, id] of [
      [[meeshoPage(meesho)], 'meesho-label'],
      [[flipkartPage(flipkart)], 'flipkart-label'],
      [[amazonPage(amazon)], 'amazon-invoice'],
    ] as const) {
      const found = detectFormat(await read([...pages]));
      expect(found.format?.id, id).toBe(id);
      expect(found.confidence).toBe(1);
    }
  });

  it('says it is unsure about a file it has never seen, instead of guessing', async () => {
    const found = detectFormat(await read([[{ x: 20, y: 40, text: 'ONDC Seller Payout Statement' }, { x: 20, y: 60, text: 'Item ABC qty 2' }]]));
    expect(found.format).toBeNull();
    expect(found.confidence).toBe(0);
  });
});

describe('reading orders out of a file', () => {
  it('reads a Meesho label: SKU, quantity, order number, day and total', async () => {
    const out = extractOrders(await read([meeshoPage(meesho)]), of('meesho-label'));
    expect(out.problems).toEqual([]);
    expect(out.orders).toEqual([{
      orderId: '333645915538767105', day: '2026-09-21', page: 1, cashOnDelivery: false, totalPaise: '27800',
      lines: [{ sku: 'TF-GTK-009', description: '', qty: 1, amountPaise: null }],
    }]);
  });

  it('marks a Meesho order that is cash on delivery', async () => {
    const out = extractOrders(await read([meeshoPage({ ...meesho, cod: true })]), of('meesho-label'));
    expect(out.orders[0]!.cashOnDelivery).toBe(true);
  });

  it('reads a Flipkart label', async () => {
    const out = extractOrders(await read([flipkartPage(flipkart)]), of('flipkart-label'));
    expect(out.orders).toEqual([expect.objectContaining({
      orderId: 'OD338684113222924100', day: '2026-09-21', totalPaise: '21400',
      lines: [expect.objectContaining({ sku: 'TF-GTK-066', qty: 1 })],
    })]);
  });

  it('reads an Amazon invoice, with the price of the line', async () => {
    const out = extractOrders(await read([amazonPage(amazon)]), of('amazon-invoice'));
    expect(out.orders).toEqual([expect.objectContaining({
      orderId: '171-9780347-6317138', day: '2026-09-21', totalPaise: '37900',
      lines: [expect.objectContaining({ sku: 'TF-GTK-027', qty: 1, amountPaise: '37900' })],
    })]);
  });

  it('reads every page of a day’s labels', async () => {
    const pages = [
      meeshoPage(meesho),
      meeshoPage({ ...meesho, sku: 'TF-GTK-016', qty: 3, orderId: '333611115090130112', total: '540.00' }),
    ];
    const out = extractOrders(await read(pages), of('meesho-label'));
    expect(out.orders).toHaveLength(2);
    expect(out.orders.map((o) => [o.lines[0]!.sku, o.lines[0]!.qty])).toEqual([['TF-GTK-009', 1], ['TF-GTK-016', 3]]);
  });

  it('adds up an order that is printed twice rather than counting it twice as an order', async () => {
    const out = extractOrders(await read([meeshoPage(meesho), meeshoPage(meesho)]), of('meesho-label'));
    expect(out.orders).toHaveLength(1);
    expect(out.orders[0]!.lines).toHaveLength(2);
  });

  it('skips a cover page and reports a page it cannot read', async () => {
    const broken = meeshoPage(meesho).filter((p) => p.text !== '333645915538767105');
    const out = extractOrders(await read([[{ x: 20, y: 40, text: 'Pick list summary' }], broken]), of('meesho-label'));
    expect(out.orders).toEqual([]);
    expect(out.problems).toEqual([{ page: 2, why: 'no order number found' }]);
  });
});

describe('layouts that shift when the text is long', () => {
  it('finds the Meesho order number when a wrapped address pushes it down a row', async () => {
    const out = extractOrders(await read([meeshoPageWithWrappedAddress(meesho)]), of('meesho-label'));
    expect(out.problems).toEqual([]);
    expect(out.orders[0]).toEqual(expect.objectContaining({ orderId: '333645915538767105', day: '2026-09-21' }));
  });

  it('finds an Amazon SKU split across lines, with the amounts printed between the halves', async () => {
    const out = extractOrders(await read([amazonPageWithSplitSku(amazon)]), of('amazon-invoice'));
    expect(out.problems).toEqual([]);
    expect(out.orders[0]!.lines).toEqual([expect.objectContaining({ sku: 'TF-GTK-027', qty: 1, amountPaise: '37900' })]);
  });
});

describe('dates', () => {
  it('reads the way each marketplace writes them', () => {
    expect(readDay('21.09.2026', 'DMY')).toBe('2026-09-21');
    expect(readDay('Order Date: 21-09-2026, 03:46 PM', 'DMY')).toBe('2026-09-21');
    expect(readDay('2026-09-21', 'YMD')).toBe('2026-09-21');
    expect(readDay('not a date', 'DMY')).toBeNull();
    expect(readDay('32.09.2026', 'DMY')).toBeNull();
  });
});

describe('a date chosen by the owner', () => {
  it('overrides the day printed on a PDF', async () => {
    const { previewPdf } = await import('../src/lib/marketplace/pipeline');
    const { newOrgState } = await import('../src/state/store');
    const pdf = makePdf([meeshoPage(meesho), meeshoPage({ ...meesho, orderId: 'Z9', orderDate: '19.09.2026' })]);

    const asFiled = await previewPdf(pdf, newOrgState('Shop'));
    expect([...new Set(asFiled.orders.map((o) => o.day))].sort()).toEqual(['2026-09-19', '2026-09-21']);

    const onOneDay = await previewPdf(pdf, newOrgState('Shop'), '2026-09-22');
    expect(onOneDay.orders.every((o) => o.day === '2026-09-22')).toBe(true);
  });
});
