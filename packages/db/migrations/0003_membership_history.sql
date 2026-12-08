-- Memberships are append-only: changing someone's access revokes the old rows and
-- writes new ones, so "who could do what, and when" stays answerable.
--
-- The original UNIQUE (org_id, store_id, user_id) made that impossible. A revoked
-- row keeps occupying the slot, so re-granting the same store to the same person
-- collided and the whole update failed. Found by promoting a cashier to manager.
--
-- The constraint that is actually wanted is "at most one LIVE membership per
-- person per store" — history is unconstrained.

ALTER TABLE memberships DROP CONSTRAINT IF EXISTS memberships_unique;

CREATE UNIQUE INDEX IF NOT EXISTS memberships_live_unique
  ON memberships (org_id, store_id, user_id)
  WHERE revoked_at IS NULL;

-- store_id is NULL for "every store", and NULL is never equal to NULL in a unique
-- index, so the row above does not constrain the all-stores case at all. This
-- second index does: at most one live all-stores membership per person.
CREATE UNIQUE INDEX IF NOT EXISTS memberships_live_all_stores_unique
  ON memberships (org_id, user_id)
  WHERE revoked_at IS NULL AND store_id IS NULL;
