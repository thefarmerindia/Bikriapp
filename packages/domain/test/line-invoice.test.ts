import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { basisPoints, format, milliunits, paise, rupees } from '../src/money.js';
import { computeLine } from '../src/line.js';
import { computeInvoice } from '../src/invoice.js';

const SLABS = [0, 500, 1800, 4000];

const lineArb = fc.record({
  unitPrice: fc.bigInt({ min: 1n, max: 500_00n }).map(paise),
  quantity: fc.integer({ min: 1, max: 50 }).map(milliunits),
  rate: fc.constantFrom(...SLABS).map(basisPoints),
  mode: fc.constantFrom('INCLUSIVE' as const, 'EXCLUSIVE' as const),
});

describe('computeLine', () => {
  it('rejects a discount larger than the line, or a negative one', () => {
    const args = {
      unitPrice: rupees(100), quantity: milliunits(1),
      rate: basisPoints(500), mode: 'INCLUSIVE' as const, interState: false,
    };
    expect(() => computeLine({ ...args, discount: rupees(101) })).toThrow(RangeError);
    expect(() => computeLine({ ...args, discount: paise(-1n) })).toThrow(RangeError);
    expect(() => computeLine({ ...args, discount: rupees(100) })).not.toThrow();
  });

  it('defaults the tier and list price when not supplied', () => {
    const l = computeLine({
      unitPrice: rupees(100), quantity: milliunits(1), discount: paise(0n),
      rate: basisPoints(500), mode: 'INCLUSIVE', interState: false,
    });
    expect(l.tier).toBe('RETAIL');
    expect(l.listPrice).toBe(rupees(100));
  });
});

describe('computeInvoice', () => {
  it('total is always taxable + tax + roundOff', () => {
    fc.assert(
      fc.property(fc.array(lineArb, { minLength: 1, maxLength: 12 }), fc.boolean(), (specs, round) => {
        const lines = specs.map((s) =>
          computeLine({ ...s, discount: paise(0n), interState: false }),
        );
        const inv = computeInvoice(lines, { roundToNearestRupee: round });
        return inv.total === inv.taxable + inv.tax + inv.roundOff;
      }),
      { numRuns: 2000 },
    );
  });

  it('sums components without losing a paise', () => {
    fc.assert(
      fc.property(fc.array(lineArb, { minLength: 1, maxLength: 12 }), (specs) => {
        const lines = specs.map((s) => computeLine({ ...s, discount: paise(0n), interState: false }));
        const inv = computeInvoice(lines);
        return (
          inv.cgst + inv.sgst + inv.igst === inv.tax &&
          inv.taxable === lines.reduce((a, l) => a + l.taxable, 0n) &&
          inv.subtotal === lines.reduce((a, l) => a + l.grossBeforeDiscount, 0n)
        );
      }),
      { numRuns: 2000 },
    );
  });

  it('rounds to a whole rupee only when asked', () => {
    const line = computeLine({
      unitPrice: rupees(240), quantity: milliunits(1), discount: paise(0n),
      rate: basisPoints(1800), mode: 'EXCLUSIVE', interState: false,
    });
    const plain = computeInvoice([line]);
    const rounded = computeInvoice([line], { roundToNearestRupee: true });
    expect(plain.roundOff).toBe(0n);
    expect(rounded.total % 100n).toBe(0n);
    expect(rounded.total - rounded.roundOff).toBe(plain.total);
  });

  it('reproduces the worked example from the billing screen', () => {
    // Five lines, MRP-inclusive, intra-state. Matches design/canvas/Main.dc.html.
    const specs = [
      { price: 285_00n, qty: 2, bp: 500 },
      { price: 28_00n, qty: 4, bp: 500 },
      { price: 285_00n, qty: 1, bp: 500 },
      { price: 115_00n, qty: 2, bp: 1800 },
      { price: 195_00n, qty: 6, bp: 1800 },
    ];
    const lines = specs.map((s) =>
      computeLine({
        unitPrice: paise(s.price), quantity: milliunits(s.qty), discount: paise(0n),
        rate: basisPoints(s.bp), mode: 'INCLUSIVE', interState: false,
      }),
    );
    const inv = computeInvoice(lines);
    expect(format(inv.subtotal)).toBe('₹2,367.00');
    expect(format(inv.total)).toBe('₹2,367.00');
    expect(inv.taxable + inv.tax).toBe(inv.total);
    expect(inv.cgst + inv.sgst).toBe(inv.tax);
    // CGST and SGST are NOT exactly equal across an invoice. Tax is rounded per
    // line and the odd paise goes to CGST, so with five lines they can differ by
    // up to five paise. The invariant that matters is that they sum to the tax.
    const skew = inv.cgst - inv.sgst;
    expect(skew).toBe(3n);
    expect(skew <= BigInt(specs.length)).toBe(true);
  });
});
