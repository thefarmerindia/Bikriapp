-- Subscription plans.
--
-- The schema always carried a `plan` column, defaulting new organisations to
-- 'free'. That tier did not exist as a product decision; it was a placeholder,
-- and the subscription model (docs/AUDIT-2026-09-10.md TASK history; TASKS.md
-- §P2.7) names the entry tier Starter. Two spellings of one tier in the
-- database would make usage counts a lie, so this is a rename, not a new column.

UPDATE "orgs" SET "plan" = 'starter' WHERE "plan" = 'free';

ALTER TABLE "orgs" ALTER COLUMN "plan" SET DEFAULT 'starter';

-- A plan id that names no tier is a billing bug: "unlimitd" would ship the free
-- tier forever. The set is fixed in @myshop/domain (packages/domain/src/plans.ts);
-- a new tier is a code release AND this constraint, never one or the other.
ALTER TABLE "orgs"
  ADD CONSTRAINT "orgs_plan_known"
  CHECK ("plan" IN ('starter', 'growth', 'pro', 'scale', 'unlimited'));