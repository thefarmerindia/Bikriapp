import { sql } from 'drizzle-orm';
import {
  boolean, index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, orgId } from './_shared';

export const orgs = pgTable('orgs', {
  id: id(),
  legalName: text('legal_name').notNull(),
  /** Nullable: many small shops are unregistered, and demanding it loses them at signup. */
  gstin: text('gstin'),
  /**
   * Sticky once true. The e-invoicing obligation attaches to the highest past
   * turnover, not the current one, so this is never derived from this year's sales.
   */
  einvoiceObligated: boolean('einvoice_obligated').notNull().default(false),
  /**
   * The org's subscription tier. Limits live in @myshop/domain/src/plans.ts; this
   * column is only the current tier. Defaults to Starter (100 bills/day).
   */
  plan: text('plan').notNull().default('starter'),
  /** Tax-inclusive by default — Indian retail quotes MRP. ADR-011. */
  priceInclusiveDefault: boolean('price_inclusive_default').notNull().default(true),
  createdAt: createdAt(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

/**
 * Where stock physically SITS — which is not the same thing as where you bill.
 *
 * Two stores pointing at one location share a single pool: selling at either
 * moves the same stock. Two locations keep it apart. A location with no store is
 * a godown. There is no "shared inventory" mode flag anywhere — same mechanism,
 * different mapping (ADR-013, docs/MULTI_STORE.md).
 */
export const stockLocations = pgTable('stock_locations', {
  id: id(),
  orgId: orgId(),
  name: text('name').notNull(),
  createdAt: createdAt(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
}, (t) => [index('stock_locations_org_idx').on(t.orgId)]);

export const stores = pgTable('stores', {
  id: id(),
  orgId: orgId(),
  name: text('name').notNull(),
  /** The pool this till bills from. Several stores may share one. */
  stockLocationId: uuid('stock_location_id').references(() => stockLocations.id),
  /**
   * Branches in one state usually share ONE registration; another state is always
   * another GSTIN (RESEARCH/006). Empty means unregistered. This decides whether a
   * transfer is a bookkeeping entry or a taxable supply.
   */
  gstin: text('gstin'),
  address: jsonb('address').notNull().default({}),
  /** Drives the CGST/SGST versus IGST decision. */
  stateCode: text('state_code'),
  /** NULL inherits the org default. */
  priceInclusiveDefault: boolean('price_inclusive_default'),
  createdAt: createdAt(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
}, (t) => [index('stores_org_idx').on(t.orgId)]);

/** Users are global: one person may work at several orgs. NOT tenant-scoped. */
export const users = pgTable('users', {
  id: id(),
  /** Email is the login. Normalised to lowercase by the server; verified by sign-in. */
  email: text('email').notNull().unique(),
  fullName: text('full_name').notNull(),
  passwordHash: text('password_hash'),
  createdAt: createdAt(),
});

/**
 * Read on every request. This is why permissions are never trusted from a token:
 * revoking a cashier has to take effect now, not in thirty days. ADR-010.
 */
export const memberships = pgTable('memberships', {
  id: id(),
  orgId: orgId(),
  /** NULL means every store in the org, including ones created later. */
  storeId: uuid('store_id'),
  userId: uuid('user_id').notNull().references(() => users.id),
  role: text('role').notNull(),
  /** Grants beyond the role preset. See docs/PERMISSIONS.md. */
  permissions: text('permissions').array().notNull().default([]),
  createdAt: createdAt(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
}, (t) => [
  // At most one LIVE membership per person per store — history is unconstrained,
  // because memberships are append-only. A plain UNIQUE here made re-granting a
  // store impossible: the revoked row kept the slot (migration 0003).
  uniqueIndex('memberships_live_unique').on(t.orgId, t.storeId, t.userId)
    .where(sql`revoked_at IS NULL`),
  // NULL store_id ("every store") is never equal to NULL, so the index above does
  // not constrain it. This one does.
  uniqueIndex('memberships_live_all_stores_unique').on(t.orgId, t.userId)
    .where(sql`revoked_at IS NULL AND store_id IS NULL`),
  index('memberships_user_idx').on(t.userId),
]);
