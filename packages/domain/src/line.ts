/**
 * One invoice line, end to end: resolve the price, apply the discount, compute tax.
 * The order of those three steps is the whole point — see `computeLine`.
 */
import { type Milliunits, type Paise, paise, sub, times } from './money.js';
import { type PriceMode, type TaxSplit, computeTax } from './tax.js';
import { type BasisPoints } from './money.js';
import { type PriceTier } from './pricing.js';

export interface LineInput {
  readonly unitPrice: Paise;
  readonly quantity: Milliunits;
  /** Absolute discount on this line, not a percentage. Zero if none. */
  readonly discount: Paise;
  readonly rate: BasisPoints;
  readonly mode: PriceMode;
  readonly interState: boolean;
  /** Carried through onto the line for reporting. */
  readonly tier?: PriceTier;
  readonly listPrice?: Paise;
}

export interface LineResult extends TaxSplit {
  /** The price actually charged per unit. Differs from `listPrice` on an override. */
  readonly unitPrice: Paise;
  readonly quantity: Milliunits;
  /** unitPrice × quantity, before any discount. */
  readonly grossBeforeDiscount: Paise;
  readonly discount: Paise;
  readonly rate: BasisPoints;
  readonly mode: PriceMode;
  readonly tier: PriceTier;
  readonly listPrice: Paise;
}

export function computeLine(input: LineInput): LineResult {
  const grossBeforeDiscount = times(input.unitPrice, input.quantity);

  if (input.discount < 0n) {
    throw new RangeError('discount cannot be negative');
  }
  if (input.discount > grossBeforeDiscount) {
    throw new RangeError('discount cannot exceed the line amount');
  }

  // The discount comes off BEFORE tax is computed. On an inclusive price the tax
  // falls with the discount; subtracting it afterwards overstates the tax and the
  // bill will not reconcile. Verified: a ₹20 discount on a ₹240 line at 5% is
  // overstated by ₹0.95 the wrong way round.
  const charged = sub(grossBeforeDiscount, input.discount);

  const split = computeTax({
    amount: charged,
    rate: input.rate,
    mode: input.mode,
    interState: input.interState,
  });

  return {
    ...split,
    unitPrice: input.unitPrice,
    quantity: input.quantity,
    grossBeforeDiscount,
    discount: input.discount,
    rate: input.rate,
    mode: input.mode,
    tier: input.tier ?? 'RETAIL',
    listPrice: input.listPrice ?? input.unitPrice,
  };
}

export const ZERO = paise(0n);
