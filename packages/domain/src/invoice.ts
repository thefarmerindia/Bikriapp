/**
 * Invoice totals.
 *
 * Tax is rounded once per line and then summed. The invoice total is the sum of
 * rounded lines, never the rounding of a sum — otherwise the printed total and the
 * line items disagree, which is the bug customers notice first.
 */
import { type Paise, add, paise, roundToRupee, sum } from './money.js';
import { type LineResult } from './line.js';

export interface InvoiceTotals {
  /** Sum of line amounts before discount. Display only. */
  readonly subtotal: Paise;
  readonly discount: Paise;
  readonly taxable: Paise;
  readonly cgst: Paise;
  readonly sgst: Paise;
  readonly igst: Paise;
  readonly tax: Paise;
  /** Adjustment to the nearest rupee. Zero when rounding is off. */
  readonly roundOff: Paise;
  /** taxable + tax + roundOff. The invariant the database also enforces. */
  readonly total: Paise;
}

export function computeInvoice(
  lines: readonly LineResult[],
  options: { readonly roundToNearestRupee?: boolean } = {},
): InvoiceTotals {
  const taxable = sum(lines.map((l) => l.taxable));
  const cgst = sum(lines.map((l) => l.cgst));
  const sgst = sum(lines.map((l) => l.sgst));
  const igst = sum(lines.map((l) => l.igst));
  const tax = sum(lines.map((l) => l.tax));

  const beforeRounding = add(taxable, tax);
  const { adjustment } = options.roundToNearestRupee
    ? roundToRupee(beforeRounding)
    : { adjustment: paise(0n) };

  return {
    subtotal: sum(lines.map((l) => l.grossBeforeDiscount)),
    discount: sum(lines.map((l) => l.discount)),
    taxable,
    cgst,
    sgst,
    igst,
    tax,
    roundOff: adjustment,
    total: add(beforeRounding, adjustment),
  };
}
