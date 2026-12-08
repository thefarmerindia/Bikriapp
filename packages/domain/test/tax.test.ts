import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { basisPoints, milliunits, paise, rupees } from '../src/money.js';
import { computeTax } from '../src/tax.js';
import { computeLine } from '../src/line.js';

/** Every rate currently in force, plus the pre-reform ones an old invoice may carry. */
const SLABS = [0, 500, 1800, 4000, 25, 150, 300, 1200, 2800];
const rate = () => fc.constantFrom(...SLABS).map(basisPoints);
const amount = () => fc.bigInt({ min: 1n, max: 50_000_00n }).map(paise);

describe('inclusive pricing', () => {
  it('reconciles exactly — taxable + tax is always the printed price', () => {
    fc.assert(
      fc.property(amount(), rate(), fc.boolean(), (gross, r, interState) => {
        const t = computeTax({ amount: gross, rate: r, mode: 'INCLUSIVE', interState });
        return t.taxable + t.tax === gross && t.gross === gross;
      }),
      { numRuns: 5000 },
    );
  });

  it('extracts tax from an MRP rather than adding it', () => {
    // ₹240.00 at 5% inclusive
    const t = computeTax({ amount: rupees(240), rate: basisPoints(500), mode: 'INCLUSIVE', interState: false });
    expect(t.taxable).toBe(22857n);
    expect(t.tax).toBe(1143n);
    expect(t.gross).toBe(24000n);
  });
});

describe('exclusive pricing', () => {
  it('adds tax on top', () => {
    const t = computeTax({ amount: rupees(240), rate: basisPoints(500), mode: 'EXCLUSIVE', interState: false });
    expect(t.taxable).toBe(24000n);
    expect(t.tax).toBe(1200n);
    expect(t.gross).toBe(25200n);
  });

  it('always satisfies taxable + tax === gross', () => {
    fc.assert(
      fc.property(amount(), rate(), fc.boolean(), (a, r, interState) => {
        const t = computeTax({ amount: a, rate: r, mode: 'EXCLUSIVE', interState });
        return t.taxable + t.tax === t.gross && t.taxable === a;
      }),
      { numRuns: 5000 },
    );
  });
});

describe('place of supply', () => {
  it('splits CGST and SGST exactly, or charges IGST alone — never both', () => {
    fc.assert(
      fc.property(amount(), rate(), fc.boolean(), (a, r, interState) => {
        const t = computeTax({ amount: a, rate: r, mode: 'INCLUSIVE', interState });
        const componentsSum = t.cgst + t.sgst + t.igst === t.tax;
        const exclusive = interState
          ? t.cgst === 0n && t.sgst === 0n
          : t.igst === 0n;
        return componentsSum && exclusive;
      }),
      { numRuns: 5000 },
    );
  });
});

describe('non-GST pricing', () => {
  it('charges no tax — the quoted price IS the total', () => {
    const t = computeTax({ amount: rupees(240), rate: basisPoints(2800), mode: 'NONTAX', interState: false });
    expect(t.taxable).toBe(24000n);
    expect(t.tax).toBe(0n);
    expect(t.cgst).toBe(0n);
    expect(t.sgst).toBe(0n);
    expect(t.igst).toBe(0n);
    expect(t.gross).toBe(24000n);
  });

  it('is invariant for any amount, any rate, either place of supply', () => {
    fc.assert(
      fc.property(amount(), rate(), fc.boolean(), (a, r, interState) => {
        const t = computeTax({ amount: a, rate: r, mode: 'NONTAX', interState });
        return t.tax === 0n && t.taxable === a && t.gross === a && t.taxable + t.tax === t.gross;
      }),
      { numRuns: 5000 },
    );
  });
});

describe('mode agreement', () => {
  it('inclusive and exclusive describe the same sale from different ends', () => {
    // Taking the taxable value an inclusive price implies, then taxing it
    // exclusively, returns the original price to within one paise of rounding.
    fc.assert(
      fc.property(amount(), rate(), (gross, r) => {
        const incl = computeTax({ amount: gross, rate: r, mode: 'INCLUSIVE', interState: false });
        const excl = computeTax({ amount: incl.taxable, rate: r, mode: 'EXCLUSIVE', interState: false });
        const drift = excl.gross - gross;
        return drift >= -1n && drift <= 1n;
      }),
      { numRuns: 5000 },
    );
  });
});

describe('discount ordering', () => {
  it('a discount can only ever reduce the tax', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 100n, max: 100_000n }).map(paise),
        fc.integer({ min: 1, max: 20 }),
        rate(),
        fc.constantFrom('INCLUSIVE' as const, 'EXCLUSIVE' as const),
        (unitPrice, qty, r, mode) => {
          const quantity = milliunits(qty);
          const base = computeLine({ unitPrice, quantity, discount: paise(0n), rate: r, mode, interState: false });
          const cut = base.grossBeforeDiscount / 4n;
          const discounted = computeLine({
            unitPrice, quantity, discount: paise(cut), rate: r, mode, interState: false,
          });
          return discounted.tax <= base.tax;
        },
      ),
      { numRuns: 3000 },
    );
  });

  it('applying the discount after tax would overstate it — the trap this ordering avoids', () => {
    // ₹240.00 at 5% inclusive, ₹20.00 discount.
    const correct = computeLine({
      unitPrice: rupees(240), quantity: milliunits(1), discount: rupees(20),
      rate: basisPoints(500), mode: 'INCLUSIVE', interState: false,
    });
    const naive = computeTax({
      amount: rupees(240), rate: basisPoints(500), mode: 'INCLUSIVE', interState: false,
    });
    expect(correct.taxable).toBe(20952n);
    expect(correct.tax).toBe(1048n);
    expect(correct.gross).toBe(22000n);
    // Taxing the full price first overstates the tax by ₹0.95.
    expect(naive.tax - correct.tax).toBe(95n);
  });
});
