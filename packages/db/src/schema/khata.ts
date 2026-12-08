import { customType, index, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { createdAt, eventTime, id, orgId, paise, recordedAt } from './_shared';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => 'bytea',
});

/**
 * The shop's customers — people who never signed up with us, and whose data is
 * DPDP-regulated. Personal fields are encrypted with a per-party key so an erasure
 * request can destroy the key and leave the financial rows standing, redacted.
 * That has to exist in the first migration; retrofitting it across 100k tenants
 * is a project, not a patch.
 */
export const parties = pgTable('parties', {
  id: id(),
  orgId: orgId(),
  /** CUSTOMER | SUPPLIER */
  kind: text('kind').notNull(),
  name: text('name').notNull(),
  phoneEnc: bytea('phone_enc'),
  /** Keyed blind index for lookup. Destroyed with the key on erasure. */
  phoneHash: text('phone_hash'),
  gstin: text('gstin'),
  /** RETAIL | WHOLESALE — drives automatic tier selection. ADR-012. */
  priceTier: text('price_tier').notNull().default('RETAIL'),
  createdAt: createdAt(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
}, (t) => [unique('parties_org_phone').on(t.orgId, t.phoneHash)]);

/**
 * A balance is NEVER stored. It is the signed sum of these entries.
 * A stored balance is the single most common source of "your app says I'm owed
 * the wrong amount" — precisely the complaint category that sinks competitors.
 */
export const khataEntries = pgTable('khata_entries', {
  id: id(),
  orgId: orgId(),
  partyId: uuid('party_id').notNull().references(() => parties.id),
  /** DEBIT (they owe more) | CREDIT (they paid). Amount is always positive. */
  direction: text('direction').notNull(),
  amountPaise: paise('amount_paise').notNull(),
  refType: text('ref_type'),
  refId: uuid('ref_id'),
  note: text('note'),
  eventTime: eventTime(),
  recordedAt: recordedAt(),
  /** Corrections are reversing entries. Nothing is ever edited. */
  reversesId: uuid('reverses_id'),
}, (t) => [index('khata_party_idx').on(t.orgId, t.partyId, t.eventTime)]);
