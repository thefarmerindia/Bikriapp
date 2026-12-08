import { bigint, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

/** Money. Always an integer count of paise, never a float. See CLAUDE.md. */
export const paise = (name: string) => bigint(name, { mode: 'bigint' });

/** Time-sortable ids, generatable on the device so nothing needs a round trip. */
export const id = () => uuid('id').primaryKey().default(sql`uuidv7()`);

/** Every tenant-owned table carries this, and every one of them gets an RLS policy. */
export const orgId = () => uuid('org_id').notNull();

export const createdAt = () =>
  timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

/**
 * When it happened in the shop, versus when we learned of it. These are different
 * for anything billed offline, and a report that confuses them is wrong.
 */
export const eventTime = () => timestamp('event_time', { withTimezone: true }).notNull();
export const recordedAt = () =>
  timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow();
