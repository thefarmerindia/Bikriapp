-- Login throttling.
--
-- Before this, an attacker could try passwords as fast as the network allowed:
-- measured at 25 guesses in 1.3 seconds against a real account, with the correct
-- password still accepted afterwards. A four-digit-style password falls in
-- minutes. See docs/HISTORY.md.
--
-- The counters live in Postgres rather than in the API process on purpose. In
-- memory they would reset on every deploy — which is frequent — and would not be
-- shared once there is more than one API instance, so an attacker could simply
-- spread guesses across instances.
--
-- Deliberately NOT a permanent lockout: that hands anybody a way to lock a shop
-- out of its own till by guessing wrong on purpose. The delay escalates, caps,
-- and always expires on its own.

ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "failed_login_count" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "locked_until" timestamptz,
  ADD COLUMN IF NOT EXISTS "last_failed_login_at" timestamptz;

-- Reading the lock state is on the path of every single sign-in.
CREATE INDEX IF NOT EXISTS "users_locked_until_idx"
  ON "users" ("locked_until") WHERE "locked_until" IS NOT NULL;
