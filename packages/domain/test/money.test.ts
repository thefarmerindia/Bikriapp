import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  add,
  applyRate,
  basisPoints,
  divRoundHalfUp,
  neg,
  sub,
  sum,
  format,
  milliunits,
  paise,
  parse,
  roundToRupee,
  rupees,
  splitHalf,
  times,
} from '../src/money.js';

const anyAmount = fc.bigInt({ min: -100_000_000_000n, max: 100_000_000_000n });

describe('divRoundHalfUp', () => {
  it('rounds half away from zero', () => {
    expect(divRoundHalfUp(5n, 2n)).toBe(3n);
    expect(divRoundHalfUp(-5n, 2n)).toBe(-3n);
    expect(divRoundHalfUp(4n, 2n)).toBe(2n);
    expect(divRoundHalfUp(1n, 3n)).toBe(0n);
    expect(divRoundHalfUp(2n, 3n)).toBe(1n);
  });

  it('rejects a non-positive denominator', () => {
    expect(() => divRoundHalfUp(1n, 0n)).toThrow(RangeError);
    expect(() => divRoundHalfUp(1n, -2n)).toThrow(RangeError);
  });

  it('never differs from the true quotient by more than half', () => {
    fc.assert(
      fc.property(anyAmount, fc.bigInt({ min: 1n, max: 100_000n }), (n, d) => {
        const q = divRoundHalfUp(n, d);
        // |n - q*d| <= d/2, expressed without division so it stays exact.
        const residual = n - q * d;
        const magnitude = residual < 0n ? -residual : residual;
        return 2n * magnitude <= d;
      }),
    );
  });
});

describe('construction', () => {
  it('builds from rupees and paise', () => {
    expect(rupees(240, 50)).toBe(24050n);
    expect(rupees(0, 5)).toBe(5n);
    expect(rupees(-12, 25)).toBe(-1225n);
  });

  it('rejects fractional or unsafe paise', () => {
    expect(() => paise(1.5)).toThrow(RangeError);
    expect(() => paise(Number.MAX_SAFE_INTEGER + 2)).toThrow(RangeError);
    expect(() => rupees(1, 100)).toThrow(RangeError);
    expect(() => rupees(1, -1)).toThrow(RangeError);
    expect(paise(250)).toBe(250n);
    expect(paise(250n)).toBe(250n);
  });

  it('scales quantities to milliunits', () => {
    expect(milliunits(1)).toBe(1000n);
    expect(milliunits(0.5)).toBe(500n);
    expect(milliunits(2.125)).toBe(2125n);
    expect(milliunits(7n)).toBe(7n);
    expect(() => milliunits(1e15)).toThrow(RangeError);
  });
});

describe('arithmetic helpers', () => {
  it('adds, subtracts, negates and sums', () => {
    expect(add(rupees(10), rupees(5))).toBe(1500n);
    expect(sub(rupees(10), rupees(5))).toBe(500n);
    expect(neg(rupees(10))).toBe(-1000n);
    expect(sum([rupees(1), rupees(2), rupees(3)])).toBe(600n);
    expect(sum([])).toBe(0n);
  });

  it('applies a basis-point rate', () => {
    expect(applyRate(rupees(100), basisPoints(1800))).toBe(1800n);
    expect(applyRate(rupees(100), basisPoints(500))).toBe(500n);
    expect(applyRate(rupees(0), basisPoints(1800))).toBe(0n);
  });

  it('rejects a rate that is not whole basis points in range', () => {
    expect(() => basisPoints(5.5)).toThrow(RangeError);
    expect(() => basisPoints(-1)).toThrow(RangeError);
    expect(() => basisPoints(1_000_001)).toThrow(RangeError);
    expect(basisPoints(4000)).toBe(4000);
  });
});

describe('splitHalf', () => {
  it('always sums back to the original — no paise is lost to CGST/SGST', () => {
    fc.assert(
      fc.property(anyAmount, (n) => {
        const [a, b] = splitHalf(paise(n));
        return a + b === n;
      }),
    );
  });

  it('puts the odd paise on the first half', () => {
    expect(splitHalf(paise(101n))).toEqual([51n, 50n]);
  });
});

describe('roundToRupee', () => {
  it('lands on a whole rupee and reports the adjustment', () => {
    fc.assert(
      fc.property(anyAmount, (n) => {
        const { rounded, adjustment } = roundToRupee(paise(n));
        return rounded % 100n === 0n && rounded - adjustment === n;
      }),
    );
  });
});

describe('times', () => {
  it('multiplies by a fractional quantity, rounding once', () => {
    expect(times(paise(28500n), milliunits(2))).toBe(57000n);
    expect(times(paise(28500n), milliunits(0.5))).toBe(14250n);
    expect(times(paise(10n), milliunits(0.333))).toBe(3n);
  });
});

describe('format and parse', () => {
  it('groups in the Indian style, not thousands', () => {
    expect(format(rupees(123456))).toBe('₹1,23,456.00');
    expect(format(rupees(1))).toBe('₹1.00');
    expect(format(rupees(999))).toBe('₹999.00');
    expect(format(rupees(1000))).toBe('₹1,000.00');
    expect(format(rupees(100000))).toBe('₹1,00,000.00');
    expect(format(rupees(10000000))).toBe('₹1,00,00,000.00');
    expect(format(rupees(842600))).toBe('₹8,42,600.00');
    expect(format(rupees(0, 5))).toBe('₹0.05');
    expect(format(rupees(-1234, 56))).toBe('-₹1,234.56');
    expect(format(rupees(2350), { symbol: false })).toBe('2,350.00');
  });

  it('round-trips every amount — no paise lost on the way to the screen', () => {
    fc.assert(
      fc.property(anyAmount, (n) => parse(format(paise(n))) === n),
    );
  });

  it('rejects text that is not an amount', () => {
    expect(() => parse('abc')).toThrow(RangeError);
    expect(() => parse('₹1.234')).toThrow(RangeError);
    expect(() => parse('')).toThrow(RangeError);
  });
});
