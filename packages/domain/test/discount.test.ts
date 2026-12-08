import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { basisPoints, milliunits, paise, rupees, type Paise } from '../src/money.js';
import { allocateBillDiscount, billDiscountTotal, percentToBasisPoints } from '../src/discount.js';
import { computeLine } from '../src/line.js';
import { computeInvoice } from '../src/invoice.js';

const amount = (): fc.Arbitrary<Paise> => fc.bigInt({ min: 0n, max: 10_000_000n }).map(paise);

describe('percentToBasisPoints', () => {
  it('converts whole and fractional percents to exact basis points', () => {
    expect(percentToBasisPoints(0)).toBe(0);
    expect(percentToBasisPoints(5)).toBe(500);
    expect(percentToBasisPoints(12.5)).toBe(1250);
    expect(percentToBasisPoints(100)).toBe(10_000);
  });

  it('rejects outside 0-100', () => {
    expect(() => percentToBasisPoints(-1)).toThrow();
    expect(() => percentToBasisPoints(100.1)).toThrow();
    expect(() => percentToBasisPoints(Number.NaN)).toThrow();
  });
});

describe('billDiscountTotal', () => {
  it('rounds a percentage once against the gross', () => {
    expect(billDiscountTotal([rupees(1000)], { kind: 'PERCENT', bp: basisPoints(1500) })).toBe(rupees(150));
    expect(billDiscountTotal([rupees(1200), rupees(800), rupees(400)], { kind: 'PERCENT', bp: basisPoints(1000) }))
      .toBe(rupees(240));
  });

  it('uses a flat amount as given', () => {
    expect(billDiscountTotal([rupees(1200), rupees(800)], { kind: 'AMOUNT', amount: rupees(50) })).toBe(rupees(50));
  });

  it('rejects a flat amount that exceeds the bill', () => {
    expect(() => billDiscountTotal([rupees(100)], { kind: 'AMOUNT', amount: rupees(101) })).toThrow(RangeError);
  });
});

describe('allocateBillDiscount', () => {
  it('sums the pieces exactly to a percentage discount', () => {
    // 10% of ₹2,400 across three lines.
    const gross = [rupees(1200), rupees(800), rupees(400)] as Paise[];
    const total = billDiscountTotal(gross, { kind: 'PERCENT', bp: basisPoints(1000) });
    const out = allocateBillDiscount(gross, total);
    const sum = out.reduce((n, p) => n + p, 0n);
    expect(sum).toBe(total);
    expect(sum).toBe(rupees(240));
    expect(out.every((p, i) => p <= (gross[i] ?? paise(0n)))).toBe(true);
  });

  it('lets a single line take the whole discount', () => {
    const out = allocateBillDiscount([rupees(1000)], rupees(50));
    expect(out).toEqual([rupees(50)]);
  });

  it('allocates a flat amount exactly across uneven lines', () => {
    const gross = [rupees(600), rupees(460), rupees(200)] as Paise[];
    const out = allocateBillDiscount(gross, rupees(189));
    const sum = out.reduce((n, p) => n + p, 0n);
    expect(sum).toBe(rupees(189));
    expect(out.every((p, i) => p <= (gross[i] ?? paise(0n)))).toBe(true);
  });

  it('never over-assigns a line (discount ≤ its own gross)', () => {
    fc.assert(
      fc.property(
        fc.array(amount(), { minLength: 0, maxLength: 20 }),
        fc.bigInt({ min: 0n, max: 100_000n }),
        (gross, total) => {
          if (gross.length === 0) return;
          const billed = gross.reduce((a, b) => a + b, 0n);
          if (total > billed) return;
          const out = allocateBillDiscount(gross, total as Paise);
          expect(out).toHaveLength(gross.length);
          expect(out.reduce((a, b) => a + b, 0n)).toBe(total);
          out.forEach((p, i) => expect(p).toBeLessThanOrEqual(gross[i]!));
        },
      ),
      { numRuns: 2000 },
    );
  });

  it('leaves a ₹200 bill with 0% discount untouched', () => {
    const gross = [rupees(200)] as Paise[];
    const total = billDiscountTotal(gross, { kind: 'PERCENT', bp: basisPoints(0) });
    expect(allocateBillDiscount(gross, total)).toEqual([paise(0n)]);
  });

  it('rejects negative gross', () => {
    expect(() => allocateBillDiscount([paise(-1n)], paise(0n))).toThrow();
  });
});

describe('discount through the invoice', () => {
  it('a bill discount always reconciles: total === taxable + tax + roundOff', () => {
    const lineArb = fc.record({
      unitPrice: fc.bigInt({ min: 1n, max: 500_00n }).map(paise),
      quantity: fc.integer({ min: 1, max: 50 }).map(milliunits),
      rate: fc.constantFrom(0, 500, 1800, 4000).map(basisPoints),
      mode: fc.constantFrom('INCLUSIVE' as const, 'EXCLUSIVE' as const, 'NONTAX' as const),
    });
    const discountArb = fc.oneof(
      fc.integer({ min: 0, max: 10_000 }).map((bp) => ({ kind: 'PERCENT' as const, bp: basisPoints(bp) })),
      fc.bigInt({ min: 0n, max: 10_000_00n }).map((a) => ({ kind: 'AMOUNT' as const, amount: paise(a) })),
    );
    fc.assert(
      fc.property(
        fc.array(lineArb, { minLength: 1, maxLength: 12 }),
        discountArb,
        fc.boolean(),
        (specs, discount, round) => {
          const gross = specs.map((s) => paise((s.unitPrice * s.quantity) / 1000n));
          let total: Paise;
          try {
            total = billDiscountTotal(gross, discount);
          } catch {
            return; // amount exceeds bill — skipped, that is caught elsewhere
          }
          const discounts = allocateBillDiscount(gross, total);
          const lines = specs.map((s, i) =>
            computeLine({ ...s, discount: discounts[i] ?? paise(0n), interState: false }),
          );
          const inv = computeInvoice(lines, { roundToNearestRupee: round });
          const discountSum = discounts.reduce((a, d) => a + d, 0n);
          return inv.total === inv.taxable + inv.tax + inv.roundOff && inv.discount === discountSum;
        },
      ),
      { numRuns: 3000 },
    );
  });

  it('distributes exactly to the quoted percent of the gross', () => {
    // ₹4,000 gross, 12.5% → exactly ₹500 off.
    const gross = [rupees(1000), rupees(1000), rupees(2000)] as Paise[];
    const total = billDiscountTotal(gross, { kind: 'PERCENT', bp: percentToBasisPoints(12.5) });
    const out = allocateBillDiscount(gross, total);
    expect(out.reduce((a, d) => a + d, 0n)).toBe(rupees(500));
    expect(out.every((p, i) => p <= (gross[i] ?? paise(0n)))).toBe(true);
  });

  it('a flat amount is preserved exactly onto widespread lines', () => {
    const gross = [rupees(1), rupees(1), rupees(998)] as Paise[];
    const out = allocateBillDiscount(gross, rupees(333));
    expect(out.reduce((a, d) => a + d, 0n)).toBe(rupees(333));
    expect(out.every((p, i) => p <= (gross[i] ?? paise(0n)))).toBe(true);
  });
});