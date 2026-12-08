-- Account identity moves from a phone number to an email address, and email
-- one-time-passcode login is switched on.
--
-- The login key is the account's email, normalised to lowercase by the server
-- (apps/api/src/auth.ts normaliseEmail). The table keeps one key per person and
-- the same UNIQUE that phones had — the constraint is renamed, not dropped.
--
-- Rows that carried phone numbers (pre-production dev/test accounts) get a
-- deterministic placeholder so the unique index still holds; there is no way to
-- invent someone's real address from a number. Any such account is disposable
-- dev data and can be re-created with its real email.
ALTER TABLE "users" RENAME COLUMN "phone" TO "email";
ALTER TABLE "users" RENAME CONSTRAINT "users_phone_unique" TO "users_email_unique";

UPDATE "users" SET "email" = 'user-' || lower("email") || '@myshop.invalid'
WHERE "email" !~ '@';

-- Same shape the server enforces. A CHECK makes the boundary load-bearing even
-- for a direct database insert, which is precisely the case worth guarding.
ALTER TABLE "users"
  ADD CONSTRAINT "users_email_format" CHECK ("email" ~* '^[^\s@]+@[^\s@]+\.[^\s@]+$');

-- One-time passcodes. Like sessions and users this is auth plumbing, NOT tenant
-- data, so it deliberately has no org_id and no RLS policy.
CREATE TABLE "otp_codes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "email" text NOT NULL,               -- normalised, lowercase
  "code_hash" text NOT NULL,           -- scrypt with parameters embedded
  "attempts" integer NOT NULL DEFAULT 0, -- 5 wrong guesses, then the code dies
  "requested_at" timestamptz NOT NULL DEFAULT now(),
  "expires_at" timestamptz NOT NULL,
  "used_at" timestamptz
);
CREATE INDEX "otp_codes_email_idx" ON "otp_codes" ("email", "requested_at" DESC);

-- Append-only throttle log: every requested code is a row, so the "5 codes an
-- hour" cap cannot be reset by deleting codes. Same append-only habit as the
-- audit log.
CREATE TABLE "otp_sends" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "email" text NOT NULL,
  "sent_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "otp_sends_email_idx" ON "otp_sends" ("email", "sent_at" DESC);