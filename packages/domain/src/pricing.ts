/**
 * Price tier resolution. See ADR-012 and DATA_MODEL.md §Price tiers.
 *
 * Applying a rate the owner set and inventing one are different acts, so they
 * resolve differently and are permissioned differently.
 */
import { type Milliunits, type Paise } from './money.js';

export type PriceTier = 'RETAIL' | 'WHOLESALE' | 'OVERRIDE';

export interface TierInputs {
  readonly retailPrice: Paise;
  /** Null when this item has no wholesale rate. Most items do not. */
  readonly wholesalePrice: Paise | null;
  /** Quantity at or above which wholesale applies automatically. Null disables it. */
  readonly wholesaleMinQty: Milliunits | null;
  readonly quantity: Milliunits;
  /** The customer is marked as a wholesale buyer. */
  readonly partyIsWholesale: boolean;
  /** An explicit price typed by a user holding `price.override`. */
  readonly overridePrice?: Paise | null;
  /** A user holding `price.wholesale` manually selected the wholesale tier. */
  readonly manualWholesale?: boolean;
}

export interface ResolvedPrice {
  readonly tier: PriceTier;
  /** The price actually charged. */
  readonly unitPrice: Paise;
  /** The tier's own price before any override. Snapshotted onto the line. */
  readonly listPrice: Paise;
}

/**
 * First match wins:
 *   1. manual override      (price.override)
 *   2. manual wholesale     (price.wholesale)
 *   3. party marked wholesale
 *   4. quantity break
 *   5. retail
 *
 * A missing wholesale rate falls through to retail rather than failing. A tier
 * that cannot be priced must never block a sale.
 */
export function resolvePrice(input: TierInputs): ResolvedPrice {
  const wholesaleAvailable = input.wholesalePrice !== null;

  const qualifiesForWholesale =
    wholesaleAvailable &&
    (input.manualWholesale === true ||
      input.partyIsWholesale ||
      (input.wholesaleMinQty !== null && input.quantity >= input.wholesaleMinQty));

  const tier: Exclude<PriceTier, 'OVERRIDE'> = qualifiesForWholesale ? 'WHOLESALE' : 'RETAIL';
  const listPrice =
    tier === 'WHOLESALE' && input.wholesalePrice !== null
      ? input.wholesalePrice
      : input.retailPrice;

  if (input.overridePrice !== undefined && input.overridePrice !== null) {
    return { tier: 'OVERRIDE', unitPrice: input.overridePrice, listPrice };
  }

  return { tier, unitPrice: listPrice, listPrice };
}
