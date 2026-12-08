import { sql } from 'drizzle-orm';
import {
  bigint, boolean, index, integer, numeric, pgTable, text, timestamp, unique, uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, eventTime, id, orgId, paise, recordedAt } from './_shared';
import { items } from './catalog';
import { parties } from './khata';
import { stores, users } from './tenancy';
import { taxRates } from './catalog';

/**
 * One series per device. Rule 46(b) permits multiple series, which is the only
 * reason an offline device can issue a legal invoice number without contacting
 * the server. ADR-005.
 *
 * ASSUMPTION A-003: unverified against a government source — CBIC's site fails
 * TLS. This scheme must not ship until that is closed. See RESEARCH/005.
 */
export const invoiceSeries = pgTable('invoice_series', {
  id: id(),
  orgId: orgId(),
  storeId: uuid('store_id').notNull().references(() => stores.id),
  /** 1-2 characters. This is what keeps two offline devices apart. */
  deviceCode: text('device_code').notNull(),
  /** 1-3 characters. */
  prefix: text('prefix').notNull(),
  /** '2627' for FY 2026-27. Numbering resets in April, not January. */
  finYear: text('fin_year').notNull(),
  nextSeq: integer('next_seq').notNull().default(1),
  createdAt: createdAt(),
}, (t) => [unique('invoice_series_unique').on(t.orgId, t.storeId, t.deviceCode, t.finYear)]);

/** A block handed to a device so it can bill through an outage. */
export const invoiceNumberBlocks = pgTable('invoice_number_blocks', {
  id: id(),
  orgId: orgId(),
  seriesId: uuid('series_id').notNull().references(() => invoiceSeries.id),
  deviceId: uuid('device_id').notNull(),
  seqFrom: integer('seq_from').notNull(),
  seqTo: integer('seq_to').notNull(),
  issuedAt: createdAt(),
  exhaustedAt: timestamp('exhausted_at', { withTimezone: true }),
}, (t) => [index('blocks_device_idx').on(t.orgId, t.deviceId)]);

/**
 * Never updated. A cancellation sets status; a correction is a credit note.
 *
 * The total invariant is enforced by the database itself in
 * migrations/0001_constraints.sql: total = taxable + tax + round_off. That form
 * holds in BOTH price modes — an earlier draft used
 * `subtotal - discount + tax + round_off`, which double-counts tax on an
 * inclusive-priced bill. See docs/HISTORY.md.
 */
export const invoices = pgTable('invoices', {
  /** UUIDv7 generated on the device. No round trip needed to create a bill. */
  id: uuid('id').primaryKey(),
  orgId: orgId(),
  storeId: uuid('store_id').notNull().references(() => stores.id),
  invoiceNo: text('invoice_no').notNull(),
  seriesId: uuid('series_id').notNull().references(() => invoiceSeries.id),
  partyId: uuid('party_id').references(() => parties.id),

  subtotalPaise: paise('subtotal_paise').notNull(),
  discountPaise: paise('discount_paise').notNull().default(sql`0`),
  taxablePaise: paise('taxable_paise').notNull(),
  taxPaise: paise('tax_paise').notNull(),
  roundOffPaise: paise('round_off_paise').notNull().default(sql`0`),
  totalPaise: paise('total_paise').notNull(),

  /** The resolved mode, snapshotted. Not re-derived at read time. ADR-011. */
  priceInclusive: boolean('price_inclusive').notNull(),

  /** E-invoicing fields exist from day one so they are never a backfill of live records. */
  irn: text('irn'),
  ackNo: text('ack_no'),
  ackDate: timestamp('ack_date', { withTimezone: true }),
  signedQr: text('signed_qr'),

  status: text('status').notNull().default('ISSUED'),
  eventTime: eventTime(),
  recordedAt: recordedAt(),
  deviceId: uuid('device_id').notNull(),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  /** Per-org monotonic. Drives the resumable sync pull cursor. */
  seq: bigint('seq', { mode: 'bigint' }).notNull(),
}, (t) => [
  unique('invoices_org_no').on(t.orgId, t.invoiceNo),
  index('invoices_seq_idx').on(t.orgId, t.seq),
  index('invoices_store_time_idx').on(t.orgId, t.storeId, t.eventTime),
]);

export const invoiceLines = pgTable('invoice_lines', {
  id: id(),
  orgId: orgId(),
  invoiceId: uuid('invoice_id').notNull().references(() => invoices.id),
  itemId: uuid('item_id').notNull().references(() => items.id),

  /** Snapshots — the invoice must reprint identically in five years. */
  itemName: text('item_name').notNull(),
  hsnCode: text('hsn_code'),
  qty: numeric('qty', { precision: 14, scale: 3 }).notNull(),
  unitPricePaise: paise('unit_price_paise').notNull(),
  /** The tier's price before any override. The gap between the two IS the override. */
  listPricePaise: paise('list_price_paise').notNull(),
  /** RETAIL | WHOLESALE | OVERRIDE. ADR-012. */
  priceTier: text('price_tier').notNull(),
  priceInclusive: boolean('price_inclusive').notNull(),
  costPaise: paise('cost_paise').notNull(),
  discountPaise: paise('discount_paise').notNull().default(sql`0`),

  /** The rate row that actually applied at event_time, not today's rate. */
  taxRateId: uuid('tax_rate_id').notNull().references(() => taxRates.id),
  rateBp: integer('rate_bp').notNull(),
  taxablePaise: paise('taxable_paise').notNull(),
  cgstPaise: paise('cgst_paise').notNull().default(sql`0`),
  sgstPaise: paise('sgst_paise').notNull().default(sql`0`),
  igstPaise: paise('igst_paise').notNull().default(sql`0`),
  totalPaise: paise('total_paise').notNull(),
}, (t) => [index('invoice_lines_invoice_idx').on(t.orgId, t.invoiceId)]);
