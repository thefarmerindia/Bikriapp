import { bigint, index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { orgId } from './_shared';

/** Append-only. Covers permission changes, price overrides, stock adjustments,
 *  cancellations, exports — and reads of P&L, because reading margin is worth logging. */
export const auditLog = pgTable('audit_log', {
  id: bigint('id', { mode: 'bigint' }).primaryKey().generatedAlwaysAsIdentity(),
  orgId: orgId(),
  userId: uuid('user_id'),
  deviceId: uuid('device_id'),
  action: text('action').notNull(),
  target: text('target'),
  targetId: uuid('target_id'),
  before: jsonb('before'),
  after: jsonb('after'),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('audit_org_at_idx').on(t.orgId, t.at)]);

/**
 * What makes retries free: a replayed ULID returns its original outcome instead of
 * writing a second invoice. Retained 90 days; a device offline longer must resync.
 */
export const syncCommands = pgTable('sync_commands', {
  /** The device's ULID. This is the idempotency key. */
  id: text('id').primaryKey(),
  orgId: orgId(),
  deviceId: uuid('device_id').notNull(),
  type: text('type').notNull(),
  /** applied | duplicate | rejected */
  result: text('result').notNull(),
  reason: text('reason'),
  appliedAt: timestamp('applied_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('sync_commands_device_idx').on(t.orgId, t.deviceId, t.appliedAt)]);
