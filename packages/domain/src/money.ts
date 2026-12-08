/**
 * Money.
 *
 * Every amount in this system is an integer count of paise held in a `bigint`.
 * Never a float, never a JS `number` (see CLAUDE.md). The prototype stored money
 * as SQLite REAL and derived tax by division; that is one of the reasons it is
 * being replaced.
 */

declare const brand: unique symbol;

/** An integer number of paise. 100 paise = ₹1. */
export type Paise = bigint & { readonly [brand]: 'Paise' };

/** A quantity in thousandths of a unit, matching `numeric(14,3)` in the schema. */
export type Milliunits = bigint & { readonly [brand]: 'Milliunits' };

/** A tax rate in basis points. 5% = 500, 18% = 1800. Integers all the way down. */
export type BasisPoints = number & { readonly [brand]: 'BasisPoints' };

const BP_SCALE = 10_000n;
const MILLI_SCALE = 1_000n;

export function paise(value: bigint | number): Paise {
  if (typeof value === 'number') {
    if (!Number.isInteger(value)) {
      throw new RangeError(`paise() needs a whole number of paise, got ${value}`);
    }
    if (!Number.isSafeInteger(value)) {
      throw new RangeError(`paise() lost precision at ${value}; pass a bigint`);
    }
    return BigInt(value) as Paise;
  }
  return value as Paise;
}

/** Build paise from rupees and paise parts, e.g. `rupees(240, 50)` is ₹240.50. */
export function rupees(whole: number | bigint, fraction = 0): Paise {
  if (!Number.isInteger(Number(fraction)) || fraction < 0 || fraction > 99) {
    throw new RangeError(`fraction must be 0-99 paise, got ${fraction}`);
  }
  const w = BigInt(whole);
  const f = BigInt(fraction);
  return ((w < 0n ? w * 100n - f : w * 100n + f)) as Paise;
}

export function milliunits(value: bigint | number): Milliunits {
  if (typeof value === 'number') {
    const scaled = Math.round(value * 1000);
    if (!Number.isSafeInteger(scaled)) {
      throw new RangeError(`quantity ${value} is out of range`);
    }
    return BigInt(scaled) as Milliunits;
  }
  return value as Milliunits;
}

export function basisPoints(value: number): BasisPoints {
  if (!Number.isInteger(value) || value < 0 || value > 1_000_000) {
    throw new RangeError(`rate must be a whole number of basis points, got ${value}`);
  }
  return value as BasisPoints;
}

/**
 * Integer division rounded half away from zero.
 *
 * This is the ONLY place rounding happens in the money path. Every caller that
 * needs a rounded result goes through here, so the rule is stated once and can
 * be changed in one place if the accountants ask for banker's rounding.
 */
export function divRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    throw new RangeError('denominator must be positive');
  }
  const negative = numerator < 0n;
  const magnitude = negative ? -numerator : numerator;
  const quotient = (2n * magnitude + denominator) / (2n * denominator);
  return negative ? -quotient : quotient;
}

export const add = (a: Paise, b: Paise): Paise => (a + b) as Paise;
export const sub = (a: Paise, b: Paise): Paise => (a - b) as Paise;
export const neg = (a: Paise): Paise => -a as Paise;
export const sum = (xs: readonly Paise[]): Paise =>
  xs.reduce((acc, x) => (acc + x) as Paise, 0n as Paise);

/** Multiply an amount by a quantity expressed in milliunits, rounding once. */
export function times(amount: Paise, quantity: Milliunits): Paise {
  return divRoundHalfUp(amount * quantity, MILLI_SCALE) as Paise;
}

/** Apply a basis-point rate to an amount, rounding once. */
export function applyRate(amount: Paise, rate: BasisPoints): Paise {
  return divRoundHalfUp(amount * BigInt(rate), BP_SCALE) as Paise;
}

/**
 * Split an amount into two halves that sum back exactly.
 * Used for the CGST/SGST split, where losing a paise is a reconciliation bug.
 */
export function splitHalf(amount: Paise): readonly [Paise, Paise] {
  const first = divRoundHalfUp(amount, 2n) as Paise;
  return [first, sub(amount, first)];
}

/** Round to the nearest whole rupee, returning the adjustment (the `round_off` field). */
export function roundToRupee(amount: Paise): { rounded: Paise; adjustment: Paise } {
  const rounded = (divRoundHalfUp(amount, 100n) * 100n) as Paise;
  return { rounded, adjustment: sub(rounded, amount) };
}

/**
 * Format for display with Indian digit grouping: ₹1,23,456.00.
 *
 * Built by string manipulation rather than `Number` so that large amounts cannot
 * lose precision on the way to the screen. Getting the lakh/crore grouping wrong
 * marks the product as foreign-built.
 */
export function format(amount: Paise, options: { symbol?: boolean } = {}): string {
  const { symbol = true } = options;
  const negative = amount < 0n;
  const magnitude = negative ? -amount : amount;

  const wholeRupees = (magnitude / 100n).toString();
  const fraction = (magnitude % 100n).toString().padStart(2, '0');

  let grouped: string;
  if (wholeRupees.length <= 3) {
    grouped = wholeRupees;
  } else {
    const lastThree = wholeRupees.slice(-3);
    const rest = wholeRupees.slice(0, -3);
    const pairs = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    grouped = `${pairs},${lastThree}`;
  }

  return `${negative ? '-' : ''}${symbol ? '₹' : ''}${grouped}.${fraction}`;
}

/** Inverse of `format`. `parse(format(x)) === x` for every representable amount. */
export function parse(text: string): Paise {
  const trimmed = text.trim();
  const negative = trimmed.startsWith('-');
  const cleaned = trimmed.replace(/^-/, '').replace(/[₹,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    throw new RangeError(`cannot parse "${text}" as an amount`);
  }
  const [whole = '0', fraction = ''] = cleaned.split('.');
  const value = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  return (negative ? -value : value) as Paise;
}

/* ------------------------------------------------------------ in words -- */

const ONES = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
  'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen',
  'Eighteen', 'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function belowHundred(n: number): string {
  if (n < 20) return ONES[n] ?? '';
  const unit = n % 10;
  return `${TENS[Math.floor(n / 10)] ?? ''}${unit === 0 ? '' : ` ${ONES[unit] ?? ''}`}`;
}

function belowThousand(n: number): string {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  return [hundreds > 0 ? `${ONES[hundreds] ?? ''} Hundred` : '', rest > 0 ? belowHundred(rest) : '']
    .filter((w) => w !== '')
    .join(' ');
}

/**
 * Whole rupees in the Indian system: crore, lakh, thousand — never million.
 * A crore count above 99 is itself spelled out, so 1,500 crore reads
 * "One Thousand Five Hundred Crore", which is how it is said.
 */
function indianWords(n: bigint): string {
  if (n === 0n) return 'Zero';
  const crore = n / 10_000_000n;
  const lakh = Number((n % 10_000_000n) / 100_000n);
  const thousand = Number((n % 100_000n) / 1_000n);
  const rest = Number(n % 1_000n);
  return [
    crore > 0n ? `${indianWords(crore)} Crore` : '',
    lakh > 0 ? `${belowHundred(lakh)} Lakh` : '',
    thousand > 0 ? `${belowHundred(thousand)} Thousand` : '',
    rest > 0 ? belowThousand(rest) : '',
  ].filter((w) => w !== '').join(' ');
}

/**
 * An amount as it is written on an Indian bill: "Rupees Three Hundred Nine and
 * Fifty Paise Only". Exact, from integer paise — never through a float, so a
 * figure in words can never disagree with the same figure in digits.
 */
export function amountInWords(amount: Paise): string {
  const negative = amount < 0n;
  const magnitude = negative ? -amount : amount;
  const whole = magnitude / 100n;
  const fraction = Number(magnitude % 100n);

  const body = whole === 0n && fraction > 0
    ? `${belowHundred(fraction)} Paise`
    : `Rupees ${indianWords(whole)}${fraction > 0 ? ` and ${belowHundred(fraction)} Paise` : ''}`;
  return `${negative ? 'Minus ' : ''}${body} Only`;
}
