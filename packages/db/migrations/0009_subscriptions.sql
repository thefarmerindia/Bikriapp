-- Subscriptions: a clock and a money ledger, where there was only a label.
--
-- `orgs.plan` already said WHICH tier a shop was on. Nothing said whether it had
-- been paid for, or until when — and `POST /api/plan` set any tier, including
-- unlimited, for free. This adds the two things that were missing.
--
-- Status is DERIVED from `current_period_end` at read time (see
-- packages/domain/src/subscription.ts). The column below records only what a
-- clock cannot work out for itself: a cancellation. A stored "active" is never
-- trusted on its own, because a row saying active with a period that ended in
-- March is a row nobody has looked at since March.

ALTER TABLE "orgs"
  ADD COLUMN IF NOT EXISTS "sub_status" text NOT NULL DEFAULT 'active',
  -- NULL means "this plan never expires" — the free tier. It must never be
  -- read as "expired long ago"; those are different facts and the domain
  -- keeps them apart.
  ADD COLUMN IF NOT EXISTS "current_period_end" timestamptz;

ALTER TABLE "orgs"
  DROP CONSTRAINT IF EXISTS "orgs_sub_status_known";
ALTER TABLE "orgs"
  ADD CONSTRAINT "orgs_sub_status_known"
  CHECK ("sub_status" IN ('active', 'past_due', 'lapsed', 'cancelled'));

-- Every existing shop is on Starter, which is free and cannot lapse, so leaving
-- current_period_end NULL is correct for all of them. A paid tier with a NULL
-- period reads as lapsed, which is exactly right for a tier nobody paid for.

-- --------------------------------------------------------------------------
-- The money ledger.
--
-- Append-only, like every other financial record here (CLAUDE.md): a refund is
-- a reversing row, never an UPDATE, so "what did this shop owe, and when" always
-- replays to the same answer. Amounts are integer paise in a bigint; a REAL here
-- would be the same mistake the prototype made with invoice totals.

CREATE TABLE IF NOT EXISTS "subscription_events" (
  "id"            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "org_id"        uuid NOT NULL REFERENCES "orgs"("id") ON DELETE CASCADE,

  -- What happened. 'charge' raises what is owed; 'payment' settles it;
  -- 'refund' reverses a payment; 'adjustment' is a deliberate correction with
  -- a reason. 'plan_change' records a tier moving, with no money attached.
  "kind"          text NOT NULL,
  "plan"          text NOT NULL,

  -- Signed paise. Positive is money the shop owes us, negative is money going
  -- back. Zero for a plan_change.
  "amount_paise"  bigint NOT NULL DEFAULT 0,

  -- The period this row pays for. NULL on rows that are not about a period.
  "period_start"  date,
  "period_end"    date,

  -- Where the money came from. 'manual' is a UPI transfer someone confirmed by
  -- hand; a provider writes its own name and reference here later, through the
  -- same rows. The seam is deliberately this thin.
  "provider"      text NOT NULL DEFAULT 'manual',
  "provider_ref"  text,

  -- Free text the operator can act on: a UTR, "waived, network outage 3 Oct".
  "note"          text NOT NULL DEFAULT '',

  -- Who recorded it. NULL for a provider webhook, which has no person behind it.
  "actor_user_id" uuid REFERENCES "users"("id"),

  -- When it happened in the business, and when we learned of it. Different
  -- facts: a UPI transfer made on Friday may be confirmed on Monday, and a
  -- report that confuses the two is wrong.
  "event_time"    timestamptz NOT NULL DEFAULT now(),
  "recorded_at"   timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE "subscription_events"
  DROP CONSTRAINT IF EXISTS "subscription_events_kind_known";
ALTER TABLE "subscription_events"
  ADD CONSTRAINT "subscription_events_kind_known"
  CHECK ("kind" IN ('charge', 'payment', 'refund', 'adjustment', 'plan_change'));

ALTER TABLE "subscription_events"
  DROP CONSTRAINT IF EXISTS "subscription_events_plan_known";
ALTER TABLE "subscription_events"
  ADD CONSTRAINT "subscription_events_plan_known"
  CHECK ("plan" IN ('starter', 'growth', 'pro', 'scale', 'unlimited'));

-- A provider must never be able to credit the same payment twice, however many
-- times it retries its webhook.
CREATE UNIQUE INDEX IF NOT EXISTS "subscription_events_provider_ref_unique"
  ON "subscription_events" ("provider", "provider_ref")
  WHERE "provider_ref" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "subscription_events_org_time"
  ON "subscription_events" ("org_id", "event_time" DESC);

-- Append-only, enforced by the database rather than by everyone remembering.
-- Corrections are reversing rows; that is the whole point of a ledger.
CREATE OR REPLACE FUNCTION "subscription_events_are_append_only"()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION
    'subscription_events is append-only: post a reversing row instead of %', TG_OP;
END;
$$;

DROP TRIGGER IF EXISTS "subscription_events_no_update" ON "subscription_events";
CREATE TRIGGER "subscription_events_no_update"
  BEFORE UPDATE OR DELETE ON "subscription_events"
  FOR EACH ROW EXECUTE FUNCTION "subscription_events_are_append_only"();

-- RLS is applied by packages/db/src/rls.ts, which runs after every migration.
-- `subscription_events` is registered in TENANT_TABLES there, so the isolation
-- audit covers it; a tenant table without a policy fails CI.
