# Multi-store

How one owner runs several outlets, with either a shared or a separate inventory.
The decision behind it is `DECISIONS/ADR-013`.

**Status: built.** `apps/web` has stores, locations, a switcher, transfers and a
consolidated Dashboard; `packages/db` was re-grained onto `location_id` by
migration 0004, so the schema below is the schema that exists.

**Two pieces of §3 are still only a plan**: `store_items` exists in the app model
but has no table and no editing UI, and there is no `stock_transfers` table — the
app links the two halves of a transfer by `transferId`, which migration 0004 added
to `stock_ledger`.

---

## 1. The model

Three things, deliberately separate:

```
Organisation            the business — the tenant boundary, the billing account
 ├── Store              where you BILL. Invoice series, staff, counter.
 └── StockLocation      where goods physically ARE. A godown, or a shop's shelves.

Store.stock_location_id ──▶ StockLocation
```

**Stock is physical — it sits somewhere, and that somewhere is not the same thing
as the till it is billed at.** Everything follows from that one sentence.

### The two arrangements you asked for

| You want | You set up | What happens |
|---|---|---|
| **Same inventory** | 2 stores → **1** location | Counter 1 sells the last packet; counter 2 sees zero at once. Separate invoice numbering, one stock pool |
| **Different inventory** | 2 stores → **2** locations | MG Road and Kothrud reorder independently. Transfers move goods between them |

There is **no mode flag**. Both are the same mechanism with a different mapping,
which is why a chain can mix them: the flagship's two counters share a pool while
the branches each have their own.

### A third case, for free

An outlet that bills nothing — a central godown — is a `StockLocation` with no
store pointing at it. Goods are received there and transferred out.

---

## 2. Catalogue scope — the second, independent axis

Inventory scope answers *how much*. Catalogue scope answers *which items and at
what price*. They are separate questions and must not be welded together.

- **Items are organisation-level.** One master list. Add "Aashirvaad Atta 5kg"
  once, not per branch.
- **`store_items` is an override table**, all columns nullable, `NULL` meaning
  inherit:

```sql
CREATE TABLE store_items (
  org_id        uuid NOT NULL,
  store_id      uuid NOT NULL,
  item_id       uuid NOT NULL,
  price_paise   bigint,        -- NULL = use the org price
  wholesale_paise bigint,      -- NULL = use the org wholesale price
  active        boolean,       -- NULL = inherit; false = this store does not sell it
  PRIMARY KEY (org_id, store_id, item_id)
);
```

So:

| Arrangement | How |
|---|---|
| Identical catalogue everywhere | No `store_items` rows at all |
| Same items, airport branch charges more | Override `price_paise` at that store |
| Branch does not stock cigarettes | `active = false` there |
| Genuinely different formats | Override `active` broadly, or split into two orgs |

**Price resolution gains one step**, ahead of everything in ADR-012:

```
store override → item override → party tier → quantity break → retail
```

---

## 3. What changes in the schema

| Change | Why |
|---|---|
| New `stock_locations` table | The pool goods sit in |
| `stores.stock_location_id` FK, `NOT NULL` | Every store bills from exactly one pool |
| `stock_ledger.store_id` → `stock_location_id` | **The grain change.** Movements belong to a place, not a till |
| `stock_levels` PK → `(org_id, location_id, item_id)` | Follows the ledger |
| New `store_items` | Per-store price and availability |
| `stock_transfers` (id, from_location, to_location, at, by) | Two ledger rows linked by one transfer |

**Unchanged:** `invoices.store_id` stays. You bill *at a store*; the sale deducts
from that store's location. Keeping both is what lets per-store P&L and per-location
stock coexist.

### Transfers

A transfer is two append-only ledger rows sharing a `transfer_id` — `TRANSFER_OUT`
at the source, `TRANSFER_IN` at the destination — written in one transaction. Stock
is therefore never in limbo, and the transfer is auditable from either end.

In-transit stock (goods dispatched but not received) is **deliberately not modelled
in v1**. A kirana chain moves goods by scooter across town; a receipt step is
ceremony the shop will skip, and an unreceived-transfer queue nobody clears is
worse than no queue at all. Revisit if a customer moves stock between cities.

---

## 4. What changes in the app

`apps/web` today has no store concept. Adding it touches:

| Area | Change |
|---|---|
| State | `stores[]`, `stockLocations[]`, `currentStoreId` |
| Top bar | A store switcher, next to the shop name |
| `stockOf(itemId)` | → `stockOf(locationId, itemId)`. **Every call site** |
| Price resolution | Store override consulted first |
| Invoice series | Per `(store, device, financial year)` — already the schema's unique key |
| Manage | A Stores tab: create, set location, share or separate |
| Reports | Per-store, plus consolidated for org-wide roles |
| Permissions | `membership.store_id = NULL` already means all stores |

### The onboarding rule that keeps it invisible

A shop with one outlet must never see the word "location". Signup creates one store
and one location silently, linked. The concept only surfaces when a second store is
added, and the question asked then is in plain language:

> **Does this outlet keep its own stock?**
> ○ Yes — separate stock *(new location)*
> ○ No — shares stock with MG Road *(same location)*

---

## 5. Rules that fall out

1. **Changing a store's location never rewrites history.** Past movements stay with
   the location that held them. The switch applies from that moment, and the UI
   says so, because silently re-homing a year of ledger would corrupt every
   historical stock report.
2. **Negative stock is per location** and still allowed — a shop sells the last
   packet the system forgot about (`ARCHITECTURE.md` §7).
3. **Stock counts are per location; money is per store.** A report that mixes them
   is wrong, and each screen must say which it shows.
4. **Deleting a location with a non-zero balance is refused.** Transfer the goods
   out first — otherwise the stock silently ceases to exist.
5. **A store's invoice series is its own**, always, even when two stores share a
   pool. Rule 46(b) numbering is per series, and two tills must never collide
   (ADR-005).

---

## 6. Build order

Each step is shippable and leaves the app working.

| # | Step | Note |
|---|---|---|
| 1 | `stock_locations` + `stores.stock_location_id` in `packages/db` | DONE — migration 0004 |
| 2 | Re-grain `stock_ledger`/`stock_levels` onto `location_id` | The migration to get right. No production data yet — do it now |
| 3 | `stores`/`locations` in `apps/web` state, seeded as one-and-one | Invisible to a single-shop user |
| 4 | Store switcher + `stockOf(location, item)` everywhere | The mechanical pass |
| 5 | Manage → Stores: add a store, share or separate | Where the choice is actually made |
| 6 | `store_items` overrides + the extra resolution step | Property test: resolution order holds |
| 7 | Transfers, two linked ledger rows | Property test: sum across locations is conserved |
| 8 | Per-store and consolidated reporting | Respecting `membership.store_id` |

**Do steps 1–2 before `apps/api` exists.** Re-graining the stock ledger after an
API is serving it is a migration with downtime; doing it now is a schema edit.

---

## 7. What this does not cover

- In-transit stock (§3)
- Per-store tax registration — a GSTIN per state is a real Indian requirement for a
  chain crossing state lines, and is **not** designed yet
- Inter-store pricing/settlement between franchise owners
- Per-store opening/closing hours, or store-level cash reconciliation
