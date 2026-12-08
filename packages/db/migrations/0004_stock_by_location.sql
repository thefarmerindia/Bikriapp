-- Stock sits in a LOCATION, not in a store (ADR-013, docs/MULTI_STORE.md).
--
-- A store is where you bill. A location is where the goods physically are. Two
-- stores pointing at one location share a pool — selling at either moves the same
-- stock; two locations keep it apart. There is no "shared inventory" flag: it is
-- the same mechanism with a different mapping.
--
-- Keying the ledger by store_id made the shared case impossible to express. The
-- app model was re-grained on 2026-09-09; this brings the database in line before
-- apps/api starts serving stock, which is the last moment it is cheap.

CREATE TABLE IF NOT EXISTS stock_locations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL,
  name        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);
CREATE INDEX IF NOT EXISTS stock_locations_org_idx ON stock_locations (org_id);

ALTER TABLE stores ADD COLUMN IF NOT EXISTS stock_location_id uuid REFERENCES stock_locations (id);
-- Branches in one state usually share one registration; another state is always
-- another GSTIN. This decides whether a transfer is bookkeeping or a supply.
ALTER TABLE stores ADD COLUMN IF NOT EXISTS gstin text;

-- Every existing store gets its own location, which preserves today's behaviour
-- exactly: nothing was shared before, so nothing becomes shared now. An owner
-- points two stores at one location later, deliberately.
INSERT INTO stock_locations (org_id, name)
SELECT s.org_id, s.name FROM stores s WHERE s.stock_location_id IS NULL;

UPDATE stores s SET stock_location_id = l.id
FROM stock_locations l
WHERE s.stock_location_id IS NULL AND l.org_id = s.org_id AND l.name = s.name;

/* ------------------------------------------------------------ the ledger -- */

ALTER TABLE stock_ledger ADD COLUMN IF NOT EXISTS location_id uuid REFERENCES stock_locations (id);
ALTER TABLE stock_ledger ADD COLUMN IF NOT EXISTS transfer_id uuid;

UPDATE stock_ledger sl SET location_id = s.stock_location_id
FROM stores s WHERE sl.location_id IS NULL AND s.id = sl.store_id;

-- Refuse to continue if any row could not be placed: a stock movement with no
-- location is a quantity belonging to nowhere, and guessing would be worse.
DO $$
DECLARE orphans bigint;
BEGIN
  SELECT count(*) INTO orphans FROM stock_ledger WHERE location_id IS NULL;
  IF orphans > 0 THEN
    RAISE EXCEPTION 'stock_ledger: % row(s) have no location', orphans;
  END IF;
END
$$;

ALTER TABLE stock_ledger ALTER COLUMN location_id SET NOT NULL;
-- store_id stays, now nullable: it records where a SALE was rung up, which is
-- reporting, not the grain. A purchase into a godown has no store at all.
ALTER TABLE stock_ledger ALTER COLUMN store_id DROP NOT NULL;

DROP INDEX IF EXISTS stock_ledger_lookup_idx;
CREATE INDEX stock_ledger_lookup_idx
  ON stock_ledger (org_id, location_id, item_id, event_time);
CREATE INDEX IF NOT EXISTS stock_ledger_transfer_idx
  ON stock_ledger (transfer_id) WHERE transfer_id IS NOT NULL;

/* ------------------------------------------------- the rebuilt projection -- */

-- stock_levels is a projection of the ledger and is droppable at any time, so it
-- is rebuilt rather than migrated.
DROP TABLE IF EXISTS stock_levels;
CREATE TABLE stock_levels (
  org_id      uuid NOT NULL,
  location_id uuid NOT NULL,
  item_id     uuid NOT NULL,
  qty         numeric(14,3) NOT NULL DEFAULT 0,
  as_of_seq   bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (org_id, location_id, item_id)
);

INSERT INTO stock_levels (org_id, location_id, item_id, qty)
SELECT org_id, location_id, item_id, sum(delta)
FROM stock_ledger GROUP BY org_id, location_id, item_id;
