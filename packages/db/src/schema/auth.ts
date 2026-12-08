import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { createdAt, id } from './_shared';
import { users } from './tenancy';

/**
 * Sessions.
 *
 * Opaque tokens, not JWTs (ADR-010): the prototype signed 30-day JWTs carrying
 * `role`, so revoking a cashier did nothing for a month. A row here can be deleted
 * and the next request fails immediately.
 *
 * DEVIATION from ADR-010, which specifies Redis. Postgres is already required and
 * Redis is not yet installed; one fewer moving part matters more right now than the
 * microsecond saved per lookup. Move to Redis when session reads show up in a
 * profile, not before — the table is small and the token is indexed.
 *
 * The token is stored HASHED. A leaked database dump must not be a set of working
 * session tokens, the same reason passwords are not stored either.
 */
export const sessions = pgTable('sessions', {
  id: id(),
  /** sha256 of the bearer token. The token itself is never persisted. */
  tokenHash: text('token_hash').notNull().unique(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** Which org this session is acting in. One person may work at several. */
  orgId: uuid('org_id').notNull(),
  createdAt: createdAt(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  /** Set on sign-out or revocation; a row is kept for the audit trail. */
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  userAgent: text('user_agent'),
}, (t) => [
  index('sessions_user_idx').on(t.userId),
  index('sessions_expiry_idx').on(t.expiresAt),
]);
