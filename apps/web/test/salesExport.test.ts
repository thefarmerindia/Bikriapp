import { parseCsv, toCsv } from '@myshop/domain';
import { describe, expect, it } from 'vitest';
import { PRESETS, billRows, lineRows, monthEnd, monthStart, rupees } from '../src/lib/salesExport';
import type { Party, SavedInvoice } from '../src/state/store';

const line = (over: Partial<SavedInvoice['lines'][number]> = {}) => ({
  itemId: 'i-1', name: 'Soap 100g', sku: 'SOAP100', qty: 2, rateBp: 1800,
  tier: 'RETAIL' as const, unitPricePaise: '4500', discountPaise: '0',
  taxablePaise: '7627', taxPaise: '1373', grossPaise: '9000', costPaise: '6000',
  ...over,
});

const bill = (over: Partial<SavedInvoice> = {}): SavedInvoice => ({
  id: 'inv-1', invoiceNo: 'BK-001', seq: 1, storeId: 's-1',
  // 20:15 UTC on the 2nd is 01:45 on the 3rd in Kolkata.
  eventTime: '2026-03-02T20:15:00.000Z',
  mode: 'EXCLUSIVE', partyId: 'p-1', staffId: 'u-1', staffName: 'Ram',
  lines: [line()],
  subtotalPaise: '9000', discountPaise: '0', taxablePaise: '7627',
  taxPaise: '1373', roundOffPaise: '0', totalPaise: '9000',
  tenders: [{ method: 'CASH', amountPaise: '9000' }], onCredit: false,
  ...over,
});

const ram: Party = {
  id: 'p-1', name: 'Ram Traders', phone: '9876543210',
  isWholesale: false, address: '', note: '',
};
const nameOf = (id: string | null) => (id === 'p-1' ? ram : null);

describe('rupees', () => {
  it('writes paise as rupees, which is the bug this replaces', () => {
    // The old export wrote 12345 for ₹123.45 and every total built on the file
    // came out a hundred times too big.
    expect(rupees(12345n)).toBe('123.45');
  });

  it('keeps two decimals for round amounts and for small ones', () => {
    expect(rupees(10000n)).toBe('100.00');
    expect(rupees(5n)).toBe('0.05');
    expect(rupees(0n)).toBe('0.00');
  });

  it('writes a loss as a plain negative a spreadsheet will add up', () => {
    expect(rupees(-12345n)).toBe('-123.45');
    expect(rupees(-5n)).toBe('-0.05');
  });

  it('uses no symbol and no grouping, because those make the cell text', () => {
    const big = rupees(123456789n);
    expect(big).toBe('1234567.89');
    expect(big).not.toMatch(/[₹,]/);
  });
});

describe('billRows', () => {
  it('writes one row per bill under a header', () => {
    const rows = billRows([bill(), bill({ id: 'inv-2', invoiceNo: 'BK-002' })], nameOf);
    expect(rows).toHaveLength(3);
  });

  it('dates a bill by the shop’s own day, not by UTC', () => {
    // 01:45 IST on the 3rd. Sliced off the UTC string it would read as the 2nd,
    // and a shop that bills after midnight would find sales in the wrong month.
    expect(billRows([bill()], nameOf)[1]?.[0]).toBe('2026-03-03');
  });

  it('carries the customer, the tender and the credit flag', () => {
    const row = billRows([bill({ onCredit: true })], nameOf)[1] ?? [];
    expect(row).toContain('Ram Traders');
    expect(row).toContain('9876543210');
    expect(row).toContain('CASH');
    // By name, not position: a column added at the end must not move this.
    const header = billRows([], nameOf)[0] ?? [];
    expect(row[header.indexOf('On Credit')]).toBe('yes');
  });

  it('leaves the customer blank for a walk-in rather than inventing one', () => {
    const row = billRows([bill({ partyId: null })], nameOf)[1] ?? [];
    expect(row[2]).toBe('');
  });

  it('states P&L as selling minus cost, both net of GST', () => {
    const row = billRows([bill()], nameOf)[1] ?? [];
    const header = billRows([], nameOf)[0] ?? [];
    const at = (name: string) => row[header.indexOf(name)];
    expect(at('Selling Price (₹)')).toBe('76.27');
    expect(at('Cost Price (₹)')).toBe('60.00');
    expect(at('P&L (₹)')).toBe('16.27');
  });

  it('names every column it writes', () => {
    const rows = billRows([bill()], nameOf);
    expect(rows[1]).toHaveLength((rows[0] ?? []).length);
  });
});

describe('lineRows', () => {
  it('writes one row per item, repeating the bill on each', () => {
    const rows = lineRows([bill({ lines: [line(), line({ sku: 'OIL200', name: 'Oil' })] })], nameOf);
    expect(rows).toHaveLength(3);
    expect(rows[1]?.[1]).toBe('BK-001');
    expect(rows[2]?.[1]).toBe('BK-001');
  });

  it('writes GST as a percentage, matching what the item screen shows', () => {
    const header = lineRows([], nameOf)[0] ?? [];
    const row = lineRows([bill()], nameOf)[1] ?? [];
    expect(row[header.indexOf('GST %')]).toBe('18');
  });

  it('line P&L sums to the bill P&L', () => {
    const inv = bill({
      lines: [line(), line({ taxablePaise: '2373', costPaise: '1000', grossPaise: '2800' })],
      taxablePaise: '10000',
    });
    const header = lineRows([], nameOf)[0] ?? [];
    const at = header.indexOf('P&L (₹)');
    const lineTotal = lineRows([inv], nameOf).slice(1)
      .reduce((n, r) => n + Number(r[at]), 0);
    const billTotal = Number((billRows([inv], nameOf)[1] ?? [])[
      (billRows([], nameOf)[0] ?? []).indexOf('P&L (₹)')
    ]);
    expect(lineTotal).toBeCloseTo(billTotal, 2);
  });

  it('names every column it writes', () => {
    const rows = lineRows([bill()], nameOf);
    expect(rows[1]).toHaveLength((rows[0] ?? []).length);
  });

  it('survives a bill with no lines without inventing a row', () => {
    expect(lineRows([bill({ lines: [] })], nameOf)).toHaveLength(1);
  });
});

describe('the file itself', () => {
  it('round-trips through a CSV reader with an item name full of commas', () => {
    const inv = bill({ lines: [line({ name: 'Soap, 100g, pack of 3' })] });
    const back = parseCsv(toCsv(lineRows([inv], nameOf)));
    expect(back[1]?.[4]).toBe('Soap, 100g, pack of 3');
  });

  it('defuses an item name a spreadsheet would execute', () => {
    const inv = bill({ lines: [line({ name: '=HYPERLINK("http://evil","free")' })] });
    expect(toCsv(lineRows([inv], nameOf))).toContain("'=HYPERLINK");
  });
});

describe('presets', () => {
  it('offers this month, last month and this year', () => {
    expect(PRESETS.map((p) => p.label)).toEqual(['This month', 'Last month', 'This year']);
  });

  it('starts every month on the 1st and never before it', () => {
    expect(monthStart()).toMatch(/-01$/);
    expect(monthStart(1)).toMatch(/-01$/);
  });

  it('ends last month on its real last day', () => {
    const end = monthEnd(1);
    const next = new Date(`${end}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    // The day after the last day of a month is the 1st of the next one.
    expect(next.toISOString().slice(8, 10)).toBe('01');
  });

  it('never produces a range that runs backwards', () => {
    for (const preset of PRESETS) {
      const { from, to } = preset.range();
      expect(from <= to).toBe(true);
    }
  });
});

describe('a cancelled and replaced bill in the export', () => {
  const original = bill({ id: 'inv-1', invoiceNo: 'SHR1/2627/00001' });
  const replacement = bill({
    id: 'inv-2', invoiceNo: 'SHR1/2627/00002', totalPaise: '5000', taxablePaise: '4000', taxPaise: '1000',
    replaces: { id: 'inv-1', invoiceNo: 'SHR1/2627/00001' },
  });
  const cancellation = {
    id: 'c-1', invoiceId: 'inv-1', invoiceNo: 'SHR1/2627/00001',
    replacedById: 'inv-2', replacedByNo: 'SHR1/2627/00002',
    reason: 'Edited', at: '2026-03-02T20:30:00.000Z', staffId: 'u', staffName: 'Owner',
  };
  const col = (rows: string[][], name: string) => {
    const at = (rows[0] ?? []).indexOf(name);
    return rows.slice(1).map((r) => r[at] ?? '');
  };
  const sum = (xs: string[]) => xs.reduce((n, x) => n + Math.round(Number(x) * 100), 0);

  it('keeps the cancelled bill and adds a reversal row, so nothing vanishes', () => {
    const rows = billRows([original, replacement], nameOf, [cancellation]);
    expect(col(rows, 'Bill No').filter((n) => n === 'SHR1/2627/00001')).toHaveLength(2);
    expect(col(rows, 'Status')).toEqual(expect.arrayContaining([
      'Cancelled — replaced by SHR1/2627/00002', 'Reversal — replaced by SHR1/2627/00002', 'Replaces SHR1/2627/00001',
    ]));
  });

  it('sums every money column to the replacement alone', () => {
    const rows = billRows([original, replacement], nameOf, [cancellation]);
    expect(sum(col(rows, 'Total Charged (₹)'))).toBe(5000);
    expect(sum(col(rows, 'Selling Price (₹)'))).toBe(4000);
    expect(sum(col(rows, 'GST (₹)'))).toBe(1000);
  });

  it('nets the line export to zero for the cancelled bill too', () => {
    const rows = lineRows([original], nameOf, [cancellation]);
    expect(sum(col(rows, 'Total (₹)'))).toBe(0);
    expect(rows.slice(1).every((r) => r.length === (rows[0] ?? []).length)).toBe(true);
  });

  it('marks an ordinary bill as issued', () => {
    expect(col(billRows([bill()], nameOf), 'Status')).toEqual(['Issued']);
  });
});
