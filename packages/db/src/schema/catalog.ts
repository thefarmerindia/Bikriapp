import { sql } from 'drizzle-orm';
import { boolean, date, index, integer, numeric, pgTable, text, timestamp, unique } from 'drizzle-orm/pg-core';
import { createdAt, id, orgId, paise } from './_shared';

/**
 * Rates are time-versioned rows, never constants. The slab set changed from
 * {0,5,12,18,28} to {NIL,5,18,40} in September 2025 (verified — RESEARCH/005),
 * and an invoice must reprint with the rate that applied on its own date.
 *
 * An EXCLUDE constraint prevents overlapping periods for one HSN; without it a
 * single date can resolve to two rates and produce two different answers.
 * Added in migrations/0001_constraints.sql — Drizzle cannot express it.
 */
export const taxRates = pgTable('tax_rates', {
  id: id(),
  hsnCode: text('hsn_code').notNull(),
  /** Basis points. 5% = 500, 18% = 1800. Integers all the way down. */
  rateBp: integer('rate_bp').notNull(),
  cessBp: integer('cess_bp').notNull().default(0),
  effectiveFrom: date('effective_from').notNull(),
  /** NULL means still in force. */
  effectiveTo: date('effective_to'),
  /** The notification this came from. A rate with no provenance is a guess. */
  sourceNote: text('source_note').notNull(),
}, (t) => [index('tax_rates_hsn_idx').on(t.hsnCode, t.effectiveFrom)]);

export const items = pgTable('items', {
  id: id(),
  orgId: orgId(),
  sku: text('sku').notNull(),
  barcode: text('barcode'),
  name: text('name').notNull(),
  hsnCode: text('hsn_code'),
  unit: text('unit').notNull().default('PCS'),
  /** Visible only with the cost.view permission — omitted from responses without it. */
  costPaise: paise('cost_paise').notNull().default(sql`0`),
  /** Retail. The default tier. */
  pricePaise: paise('price_paise').notNull().default(sql`0`),
  /** NULL means this item has no wholesale rate. Most items do not. ADR-012. */
  wholesalePricePaise: paise('wholesale_price_paise'),
  /** Quantity at or above which wholesale applies automatically. NULL disables it. */
  wholesaleMinQty: numeric('wholesale_min_qty', { precision: 14, scale: 3 }),
  /** NULL inherits from store, then org. ADR-011. */
  isPriceInclusive: boolean('is_price_inclusive'),
  minStock: numeric('min_stock', { precision: 14, scale: 3 }).notNull().default('0'),
  createdAt: createdAt(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
}, (t) => [
  unique('items_org_sku').on(t.orgId, t.sku),
  index('items_org_barcode_idx').on(t.orgId, t.barcode),
]);
