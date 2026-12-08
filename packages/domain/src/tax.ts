/**
 * GST computation.
 *
 * Rates are never hardcoded here. They arrive as basis points resolved from the
 * time-versioned `tax_rates` table for the invoice's `event_time`, so a reprint
 * years later uses the rate that actually applied. The slab set changed from
 * {0,5,12,18,28} to {0,5,18,40} in September 2025 — see docs/RESEARCH/005.
 */
import {
  type BasisPoints,
  type Paise,
  applyRate,
  divRoundHalfUp,
  paise,
  splitHalf,
  sub,
} from './money.js';

/** Whether a quoted price already contains the tax. See ADR-011.
 *  NONTAX — a shop not registered for GST (below threshold, composition scheme):
 *  no tax is charged at all, the quoted price IS the total. */
export type PriceMode = 'INCLUSIVE' | 'EXCLUSIVE' | 'NONTAX';

export interface TaxSplit {
  /** Value the tax is charged on. */
  readonly taxable: Paise;
  readonly cgst: Paise;
  readonly sgst: Paise;
  readonly igst: Paise;
  /** cgst + sgst + igst. */
  readonly tax: Paise;
  /** taxable + tax. What the customer pays for this line. */
  readonly gross: Paise;
}

/**
 * Split a taxable value into its tax components.
 * Intra-state supply is CGST + SGST; inter-state is IGST. Never both.
 */
function splitByPlace(taxable: Paise, tax: Paise, interState: boolean): TaxSplit {
  const zero = paise(0n);
  if (interState) {
    return { taxable, cgst: zero, sgst: zero, igst: tax, tax, gross: (taxable + tax) as Paise };
  }
  const [cgst, sgst] = splitHalf(tax);
  return { taxable, cgst, sgst, igst: zero, tax, gross: (taxable + tax) as Paise };
}

/**
 * Compute tax for one line.
 *
 * `amount` is the money the customer is being charged for the line, AFTER any
 * discount — the discount must already be applied by the caller. Discounting an
 * inclusive price lowers the tax with it; computing tax on the undiscounted price
 * overstates it and the bill will not reconcile.
 *
 * In INCLUSIVE mode the tax is derived by SUBTRACTION rather than multiplication,
 * which makes `taxable + tax === gross` exact by construction. That is what keeps
 * the customer's printed total the clean MRP figure with no rounding residual.
 */
export function computeTax(args: {
  readonly amount: Paise;
  readonly rate: BasisPoints;
  readonly mode: PriceMode;
  readonly interState: boolean;
}): TaxSplit {
  const { amount, rate, mode, interState } = args;

  // A non-GST shop charges no tax. The whole quoted price is revenue and is what
  // the customer pays; taxable stays the amount so reports (which measure
  // revenue excluding tax) keep their one invariant: revenue excludes tax.
  if (mode === 'NONTAX') {
    const zero = paise(0n);
    return { taxable: amount, cgst: zero, sgst: zero, igst: zero, tax: zero, gross: amount };
  }

  if (mode === 'INCLUSIVE') {
    const taxable = divRoundHalfUp(amount * 10_000n, 10_000n + BigInt(rate)) as Paise;
    const tax = sub(amount, taxable);
    return splitByPlace(taxable, tax, interState);
  }

  const tax = applyRate(amount, rate);
  return splitByPlace(amount, tax, interState);
}
