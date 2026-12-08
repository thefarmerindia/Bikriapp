/**
 * Bill-level discount.
 *
 * A cashier handing out "10% off the bill" or "₹50 off" is not pricing individual
 * lines; the discount is one number on the whole bill. But the engine prices and
 * taxes per line, so a bill discount must become a per-line paise figure — and those
 * per-line pieces must sum EXACTLY to the one discounted figure the customer was
 * quoted.
 *
 * The total is computed once (the "bill discount" line on the receipt), then
 * distributed across lines by largest remainder so the pieces add up to it with no
 * drifting paise. See the invariant in `computeInvoice`.
 */
import { type BasisPoints, type Paise, divRoundHalfUp, paise, sum } from './money.js';

/** Percent expressed in basis points: 10% = 1000, 12.5% = 1250. Integer all the way down. */
export function percentToBasisPoints(percent: number): BasisPoints {
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
    throw new RangeError(`discount percent must be 0-100, got ${percent}`);
  }
  // A 12.5 hand-typed on the pad becomes 1250 basis points, exact.
  const bp = Math.round(percent * 100);
  return bp as BasisPoints;
}

/** A cashier's discount on the bill: a percentage of the total, or a flat amount. */
export type BillDiscount =
  | { readonly kind: 'PERCENT'; readonly bp: BasisPoints }
  | { readonly kind: 'AMOUNT'; readonly amount: Paise };

/**
 * One figure for the discount line on the receipt: a percentage is rounded once
 * against the gross; a flat amount is used as given. Either way the result never
 * exceeds the gross.
 */
export function billDiscountTotal(
  grossBeforeDiscount: readonly Paise[],
  discount: BillDiscount,
): Paise {
  if (grossBeforeDiscount.some((g) => g < 0n)) {
    throw new RangeError('line gross amounts cannot be negative');
  }
  const totalGross = sum(grossBeforeDiscount);

  if (discount.kind === 'PERCENT') {
    return divRoundHalfUp(totalGross * BigInt(discount.bp), 10_000n) as Paise;
  }
  if (discount.amount < 0n) {
    throw new RangeError('discount amount cannot be negative');
  }
  if (discount.amount > totalGross) {
    throw new RangeError('a discount cannot exceed the bill');
  }
  return discount.amount;
}

/**
 * Split one bill-level discount into exact per-line paise figures by largest
 * remainder: floor-shares first, leftover paise one-at-a-time to the fattest
 * fractional parts. Always satisfies:
 *   - `Σ out === total` exactly
 *   - `out[i] ≤ gross[i]` for every line
 */
export function allocateBillDiscount(
  grossBeforeDiscount: readonly Paise[],
  total: Paise,
): readonly Paise[] {
  if (total < 0n) {
    throw new RangeError('discount cannot be negative');
  }
  if (grossBeforeDiscount.some((g) => g < 0n)) {
    throw new RangeError('line gross amounts cannot be negative');
  }

  const totalGross = sum(grossBeforeDiscount);
  if (total > totalGross) {
    throw new RangeError('a discount cannot exceed the bill');
  }
  if (totalGross === 0n || total === 0n) return grossBeforeDiscount.map(() => paise(0n));

  const n = grossBeforeDiscount.length;
  const floors: Paise[] = grossBeforeDiscount.map((g) => ((g * total) / totalGross) as Paise);
  let remainder = total - sum(floors);

  // Tie-break on the fractional parts: give leftover paise to the lines whose
  // true shares are fattest above their floors.
  const fractions = grossBeforeDiscount.map((g) => (g * total) % totalGross);
  const order = [...fractions.keys()].sort((a, b) => Number(fractions[b]! - fractions[a]!));

  const out = [...floors];
  for (let i = 0; i < order.length && remainder > 0n; i += 1) {
    const at = order[i]!;
    out[at] = (out[at]! + 1n) as Paise;
    remainder -= 1n;
  }
  return out;
}