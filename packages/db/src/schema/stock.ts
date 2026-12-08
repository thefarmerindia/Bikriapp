import { sql } from 'drizzle-orm';
import { bigint, index, numeric, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { eventTime, id, orgId, recordedAt } from './_shared';
import { items } from './catalog';
import { stockLocations } from './tenancy';
import { users } from './tenancy';

/**
 * Stock is NOT a column. It is the sum of this append-only ledger.
 *
 * The prototype kept products.stock_qty AND a stock_logs table — two sources of
 * truth that drift apart the first time a write fails halfway.
 */
export const stockLedger = pgTable('stock_ledger', {
  id: id(),
  orgId: orgId(),
  /**
   * WHERE THE STOCK IS, not where it was billed. Two stores sharing a location
   * share a pool, and keying this by store made that impossible to express: the
   * same physical shelf appeared as two independent quantities (ADR-013).
   */
  locationId: uuid('location_id').notNull().references(() => stockLocations.id),
  /** Where it was billed, when it was a sale. Reporting only — never the grain. */
  storeId: uuid('store_id'),
  itemId: uuid('item_id').notNull().references(() => items.id),
  /** Signed. Negative for a sale. */
  delta: numeric('delta', { precision: 14, scale: 3 }).notNull(),
  /** SALE | PURCHASE | ADJUSTMENT | DAMAGE | RETURN | OPENING | TRANSFER_IN | TRANSFER_OUT */
  reason: text('reason').notNull(),
  refType: text('ref_type'),
  refId: uuid('ref_id'),
  /**
   * The two halves of a transfer share this. Stock is never in limbo: the OUT and
   * the IN are written together, so the total across locations is conserved.
   */
  transferId: uuid('transfer_id'),
  eventTime: eventTime(),
  recordedAt: recordedAt(),
  userId: uuid('user_id').references(() => users.id),
}, (t) => [index('stock_ledger_lookup_idx').on(t.orgId, t.locationId, t.itemId, t.eventTime)]);

/** A rebuildable projection of the ledger. Droppable at any time. */
export const stockLevels = pgTable('stock_levels', {
  orgId: orgId(),
  /** Per LOCATION. Summing this per store would double-count a shared pool. */
  locationId: uuid('location_id').notNull(),
  itemId: uuid('item_id').notNull(),
  qty: numeric('qty', { precision: 14, scale: 3 }).notNull().default('0'),
  asOfSeq: bigint('as_of_seq', { mode: 'bigint' }).notNull().default(sql`0`),
}, (t) => [primaryKey({ columns: [t.orgId, t.locationId, t.itemId] })]);
