# Architecture

**Target: 100,000+ tenant businesses, on infrastructure a single operator can afford
and reason about.**

This document explains how MyShop works and why. Where a choice was contested, the
reasoning lives in `docs/DECISIONS/`.

---

## 1. The invariants

Everything below follows from these. If a design conflicts with one of them, the
design is wrong.

1. **Money is integer paise (`bigint`).** No floats anywhere in the money path.
2. **Financial records are append-only.** A correction is a reversing entry. Nothing
   that has been issued is ever mutated.
3. **Tenant isolation is enforced by Postgres**, not by application discipline.
4. **The billing hot path never blocks on the network.**
5. **The server recomputes every amount.** Client totals are a checksum to compare
   against, never a value to store.
6. **Rates, prices and tax slabs are time-versioned.** An invoice reprints with the
   rate that applied on its own date.
7. **Stock is derived from an append-only ledger**, never a mutable counter.
8. **Every write is idempotent**, keyed by a client-generated ULID.

---

## 2. Why offline-first is the whole architecture

Research (`docs/RESEARCH/001`) found that the top complaints against the Indian
incumbents are not missing features — they are **sync failures, data mismatch and
data loss**. Meanwhile the offline-capable competitor (Vyapar) is desktop-first with
weak sync, and the well-syncing competitor (myBillBook) needs connectivity.

A shop with a dropped connection must keep billing. So:

**The client is the primary database. The server is the durable, authoritative
replica.**

This inverts the usual SaaS shape and it is the single most consequential decision
here. It also solves latency for free: the hot path — scan barcode, add line, compute
tax, total, save, print — is a local transaction against on-device SQLite. It does not
depend on our servers, our region, or the shop's internet.

| Path | Target |
|---|---|
| Add line item → total recomputed on screen | < 16 ms (one frame), local |
| Save bill + print | < 100 ms, local, no network |
| Background sync round trip | < 400 ms p95 in-region, off the hot path |
| Read API (reports, admin) | < 120 ms p95 in-region |

Server latency matters for reports and admin, not for billing. That is why a single
region in India is sufficient and a global edge network is not needed.

---

## 3. Shape

```
┌─ Device (PWA, installable, works offline) ──────────────────────┐
│  UI (React + TS)                                                │
│  packages/domain  ← pricing, tax, rounding, ledger rules        │
│  Local store: SQLite (OPFS via wa-sqlite), IndexedDB fallback   │
│  packages/sync    ← outbox + pull cursor                        │
└───────────────────────────┬─────────────────────────────────────┘
                            │ HTTPS, batched, idempotent, resumable
                            ▼
                    Caddy (TLS, rate limit)
                            ▼
┌─ apps/api (Fastify + TS) ───────────────────────────────────────┐
│  authn → authz → set app.org_id / app.user_id → handler         │
│  packages/domain  ← THE SAME CODE the device ran                │
└───────────────────────────┬─────────────────────────────────────┘
                            ▼
      Postgres 17 (RLS)              Redis (cache, locks, queues)
                            ▼
        apps/worker — projections, reports, WhatsApp, backups
```

**`packages/domain` running unchanged on both sides is load-bearing.** The device
computes a bill offline; the server recomputes it on sync from the same source. If
they disagree, the sync is rejected and flagged. A property test asserts that for any
generated cart, client and server agree to the paise.

---

## 4. Multi-tenancy

**Shared tables, `org_id` column, Postgres Row-Level Security.**

Schema-per-tenant collapses past a few hundred tenants (thousands of tables, migration
storms, file-handle exhaustion). Shared tables with RLS scale to hundreds of thousands
of tenants on one cluster, and RLS costs roughly 1–5% because the planner treats policy
predicates like `WHERE` clauses and pushes them into index scans. See ADR-002.

```sql
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoices FORCE ROW LEVEL SECURITY;   -- applies to the table owner too

CREATE POLICY org_isolation ON invoices
  USING      (org_id = current_setting('app.org_id')::uuid)
  WITH CHECK (org_id = current_setting('app.org_id')::uuid);
```

`FORCE` matters: without it the owning role bypasses the policy, which quietly
defeats the whole mechanism in exactly the environment where the app connects as owner.

The API sets `app.org_id` once per transaction from the authenticated session — never
from a request parameter. Connections are pooled through PgBouncer in **transaction**
mode, so the setting uses `SET LOCAL` and dies with the transaction. A pooled
connection must never leak one tenant's setting into another tenant's query; there is
a test for exactly this.

**Defence in depth — three layers, deliberately redundant:**

| Layer | Purpose | If it fails alone |
|---|---|---|
| UI hides forbidden actions | usability | no breach — cosmetic only |
| API asserts permission | the real gate | RLS still contains the blast radius |
| Postgres RLS | the backstop | catches every application bug |

`tools/rls-audit.ts` runs in CI: for every tenant-owned table it attempts a cross-tenant
read and write under a wrong `app.org_id` and requires zero rows and a rejected write.
A table with no policy fails the build. This is the one test that prevents a
catastrophic cross-customer data leak, and it is cheap.

---

## 5. Access control

```
Organisation        the business — the billing account, the tenant boundary
  └── Store         an outlet or godown
       └── Membership   user × store × role
```

Roles ship as presets over a permission set, and are editable:
`OWNER, MANAGER, CASHIER, ACCOUNTANT, STOCK_CLERK, VIEWER`.

Permissions are `resource.action` strings — `invoice.create`, `invoice.void`,
`price.override`, `cost.view`, `report.pnl.view`, `khata.write`, `user.manage`,
`settings.manage`.

Two defaults matter commercially, from `docs/RESEARCH/001`:

- **`cost.view` and `report.pnl.view` are OFF for cashiers.** A cashier seeing the
  purchase price is a well-known reason shop owners abandon billing software. No
  competitor markets this. We should.
- **`price.override` is OFF by default** and every use of it is logged with the user,
  the original price and the reason.

Permissions are resolved server-side per request against the database. They are **not**
read from JWT claims — the prototype's 30-day tokens carried `role`, so revoking a
cashier's access did nothing for a month. Sessions are opaque tokens in Redis with a
short TTL and server-side revocation.

---

## 6. Invoice numbering — how offline stays legal

This is the constraint that makes naive offline billing illegal, and it has a clean
solution.

Rule 46(b) of the CGST Rules requires a serial number **not exceeding 16 characters**,
**consecutive**, and **unique for a financial year** — but explicitly permits
**one or multiple series**. (Secondary sources only; see `docs/ASSUMPTIONS.md` A-003.)

Two offline devices cannot share one counter without colliding. But they can each own
a **series**:

```
  APX 2 / 2627 / 00123
   │   │    │      └── sequence, 5 digits, zero-padded (max 99,999/device/year)
   │   │    └───────── financial year, FY2026-27
   │   └────────────── device/counter code, 1-2 chars
   └────────────────── tenant prefix, 1-3 chars
                       total ≤ 16 characters, validated at configuration time
```

Each device holds a **lease on its series** and a **pre-allocated block of sequence
numbers** (default 500), fetched while online. It bills offline out of that block. At
20% remaining it requests the next block; if it cannot reach the server it warns the
cashier, and on exhaustion it refuses to issue further tax invoices rather than
issue a non-compliant one.

**The honest weakness:** if a device is lost mid-block, its unused numbers become a
gap in that series. Physical invoice books have this exact property, and the
conventional remedy is to record the unused numbers as cancelled. This is recorded as
an open compliance question in `docs/ASSUMPTIONS.md` A-004 and **needs a chartered
accountant's sign-off before launch.** It is not settled by me reading the internet.

The prototype's scheme (`APX-20260908-0001`, reset daily) is non-compliant on this
point — it is consecutive per *day*, not per financial year.

---

## 7. Sync protocol

Deliberately boring. Not a CRDT — money needs a deterministic authority, and
"conflict-free" merges of financial records produce silently wrong books. See ADR-004.

**Push** — `POST /sync/push`, a batch of commands:

```jsonc
{ "device_id": "...", "commands": [
  { "id": "01J...ULID",           // idempotency key, generated on device
    "type": "invoice.create",
    "event_time": "2026-09-08T13:32:39+05:30",   // when it happened in the shop
    "payload": { /* ... */ },
    "client_total_paise": 141950 }               // checksum, not a value we store
]}
```

The server, per command, in one transaction: replays it through `packages/domain`,
compares its own computed total against `client_total_paise`, and returns
`applied` | `duplicate` | `rejected{reason}`. A duplicate returns the original
result — retries are free, and a flaky connection can never double-post a bill.

**Pull** — `GET /sync/pull?since=<cursor>`. Each tenant has a monotonic sequence;
rows carry `seq`. The device pulls changes for its stores in `seq` order and stores
the high-water mark. Resumable by construction.

**Conflicts, decided per entity rather than by one global rule:**

| Entity | Rule |
|---|---|
| Invoice | Immutable once issued. Conflict is impossible by design. |
| Stock | Append-only ledger; concurrent deductions both apply. Negative stock is **allowed and flagged**, not blocked — a real shop sells the last packet while the system thinks it is gone, and refusing the sale loses the customer. Surfaced as an exception to reconcile. |
| Item master (name, price) | Field-level last-writer-wins on `updated_at`, device id breaking ties, with full version history retained. |
| Khata balance | Never synced as a balance. It is the sum of an append-only entry log. |

### 7a. Today's implementation: one document, revision-guarded

Until `packages/sync` (TASKS 20) lands, the shop is a single document and the
"protocol" is two endpoints with strict semantics.

**Reconnect does not throw away this device's work.** Each device persists, beside
its cache, the last cloud revision it synced plus a dirty flag
(`apps/web/src/state/store.ts`, `myshop.meta.<orgId>`). When the device meets the
cloud again it does not blindly adopt the server copy — that was how a day's
offline sales vanished after a reload. The decision (`reconcileCache`) is:

| Cache | Cloud same as last sync? | Result |
|---|---|---|
| clean | — | Adopt cloud |
| dirty | yes | **Keep cache, upload it** — the cache is the cloud plus local edits |
| dirty | no (moved) | Conflict: touch neither, show the existing flow |
| cloud has never saved | — | Keep cache and push (a fresh shop has no cloud to lose) |

The push is conditional on the freshly-read revision, so it cannot race a save on
another device. Retries re-fire on `online`, on device focus and on a slow timer,
and stop decisively on `409` (conflict), `413` (too large) and `402` (limit).

### 7b. Subscription: the daily bill ceiling, enforced on the server

Plans are a **daily invoice allowance**, counted per Asia/Kolkata calendar day
(`packages/domain/src/billingDay.ts` — the UTC boundary is not the one a shop
experiences). Tiers: Starter 100, Growth 500, Pro 1000, Scale 5000, Unlimited
(`packages/domain/src/plans.ts`; prices are placeholders, `STUBS.md`).

The tier is an `orgs.plan` row, re-read on every request (never a JWT claim). The
check happens at the document boundary on `PUT /api/state`, and it is shape-aware:
the save is refused with **402** only when it introduces *new* bills beyond the
allowance (`inBodyToday > limit && inBodyToday > usedToday`), so a shop that is
already over its cap (a late-evening burst, or a tier downgraded mid-day) can still
save items and settings. Everything refused stays on the device; the client stops
auto-retrying a 402, gates "Take payment", explains where the plan is, and resumes
at midnight.

The client is never the boundary — it only stops offering what the server would
refuse. `POST /api/plan` is owner-only and switches the tier; the next save is
enforced under the new one.

---

### 7c. Bulk import and export

Both directions are **client-side**. A spreadsheet is read in the browser, turned
into a plan, and applied to the shop document like any other edit — which then
syncs by the ordinary revision-guarded path in §7a. There is no import endpoint,
no upload, and no second way for rows to reach the catalogue, so the server's
view of a shop is unchanged by this feature existing.

**Reading.** `@myshop/domain/csv.ts` is the shared tokenizer: it sniffs the
delimiter from the header line, strips Excel's BOM, and handles quoted commas
and newlines. `apps/web/src/lib/xlsx.ts` reduces an .xlsx to the same
`string[][]` by walking the zip's central directory and inflating entries with
the browser's `DecompressionStream('deflate-raw')` — a 3.8 KB lazy chunk, loaded
only when a file is picked, against roughly 400 KB for a spreadsheet library. It
reads the first worksheet as text and nothing else: no formulas, no date serials,
no number formats. Anything it cannot read with confidence throws, and the panel
says to save as CSV, because a file read *wrongly* is worse for a shop than a
file not read.

**Planning.** `importItems.ts` is pure: grid in, plan out, nothing written. Three
rules carry the design.

- **The SKU is the identity.** A row whose SKU exists updates that item; a new SKU
  creates one. Nothing matches on name.
- **A missing column means "leave it alone"; an empty cell means "clear it".** A
  distributor's three-column price list must not blank every HSN, barcode and
  photo it touches.
- **Opening stock applies only to a new item.** Stock is a ledger (§4), and a
  bulk file rewriting counts would post no movement and explain nothing. Rows
  carrying stock for an existing item are counted and reported, not applied.

Any bad row refuses the whole file with its line number. A half-loaded catalogue
is worse than none, because the owner cannot tell which half arrived.

**Writing.** `importItems()` in the store applies the whole plan in one state
transition — not a loop over `upsertItem`, which would be hundreds of state
versions, renders and cloud saves for one file.

**Exports** go out through `toCsv`, which writes CRLF and a BOM (Excel reads the
file in the system codepage without one, and a rupee sign or a Devanagari name
becomes mojibake) and defuses any cell a spreadsheet would execute — a leading
`=`, `+`, `@` or tab gets an apostrophe. A leading `-` deliberately does not,
because every loss in a P&L starts with one and quoting them as text would break
the sums the file exists for. **Money crosses this boundary in rupees**, two
decimals, no symbol and no grouping: see HISTORY for the export that wrote paise.
Dates use `billingDayOf` (Asia/Kolkata), the same day definition the plan ceiling
uses in §7b, so "3 October" means one thing everywhere.

### 7d. Balances: derived data, stored

Stock on hand and khata balances are stored in the document (`state.balances`)
rather than summed from the ledgers on every read. This is the groundwork for
removing the document size ceiling: history is moving into append-only blocks
the till does not load, and a cashier cannot wait for last year's bills to
download before learning whether there are three packets of salt left.

Storing derived data is only safe while the derivation stays executable and
something keeps executing it, so three things hold it up.

1. **One chokepoint each.** `appendMoves` and `appendKhata` are the only ways to
   add to a ledger, and each updates the ledger and its balance in the same
   step. There is no window where a document has one without the other.
2. **The old arithmetic is kept.** `replayBalances` recomputes everything from
   the ledgers exactly as `stockOf` and `balanceOf` used to, and `balanceDrift`
   reports where two answers differ. `balances.test.ts` fuzzes 120 random
   operations across eight seeds and asserts no drift after *every step*.
3. **The ledger wins.** `adoptDocument` heals on the way in: if the stored
   figures disagree with the ledger the document carries, they are recomputed.
   A tab left open on an older build during a deploy can append without knowing
   balances exist, and this is where that is put right.

Keys are `stockKey(locationId, itemId)`, joined with NUL so no pair of ids can
run together into a key meaning something else. A balance that reaches zero is
deleted rather than stored as `0`, because the ledger has no way to express zero
except by entries cancelling out — storing it would make two documents
describing the same shop compare unequal.

`deleteItem` is the one operation that SHRINKS a ledger (an item that has never
been billed is removed outright), so it is the one whose balance cannot be
folded forward; `forgetItem` drops the matching keys.

### 7e. One door for stored documents

`adoptDocument` migrates any stored document — v3 onward — to the current shape,
and **both** the local cache and the cloud copy come through it. The cloud path
previously called `setState` on whatever B2 returned, with no migration at all.

It returns `null` for anything that is not a shop, and for anything from a NEWER
build than the one running: migrating downwards would silently drop fields this
build has never heard of. Null means "I cannot read this", never "here is a
blank shop" — see HISTORY for what inventing a blank shop cost.

### 7f. Subscription: the clock that decides continued service

`orgs.plan` said which tier a shop was on. Nothing said whether it had been paid
for, and `POST /api/plan` set any tier — including unlimited — on request. The
subscription model was a label the customer typed.

**Status is derived, never read.** `effectiveStatus` in `@myshop/domain` computes
it from `current_period_end` against the current instant. A row saying "active"
with a period that ended in March is not active; it is a row nobody has looked at
since March. Deriving means nothing has to run at midnight for a lapse to take
effect, and there is no cron whose failure silently gives the product away. The
stored column records only what a clock cannot work out: a cancellation.

Days are Asia/Kolkata days (`billingDayOf`), the same definition the daily
allowance counts by, so "your subscription ended on the 3rd" and "you used your
3rd of October allowance" mean the same 3rd of October.

The ladder:

| State | When | Service |
|---|---|---|
| `active` | inside the period, or a free plan | full |
| `past_due` | period ended, within `GRACE_DAYS` (7) | **full** — a shop mid-trade must not stop because a payment is two days late |
| `lapsed` | grace over | read-only for billing |
| `cancelled` | owner asked to stop | serves out the days already paid for, then lapses |

A free plan cannot lapse: `currentPeriodEnd` is NULL, which means "no
subscription needed here" and never "expired long ago". A PAID plan with a NULL
period is lapsed, not free — otherwise setting a tier without paying grants it
forever, which is the hole this closes.

**Enforcement is at one boundary, shape-aware.** `PUT /api/state` refuses only a
save that introduces NEW BILLS — the same mechanism the daily allowance already
used. Items, settings, stock and khata payments keep saving. Read and export are
never withdrawn anywhere: under CGST s.36 a registered person must retain books
for years (ASSUMPTIONS A-015), and a shopkeeper cannot discharge that duty
against records they are locked out of. `lapsedCapabilities()` states this once
so the API and the UI cannot drift apart about it. Sign-in is never gated.

**Money is an append-only ledger.** `subscription_events` carries `charge`,
`payment`, `refund`, `adjustment` and `plan_change` rows with `amount_paise` as
`bigint`. A database trigger refuses UPDATE and DELETE — corrections are
reversing rows — and `(provider, provider_ref)` is unique, so a webhook that
retries cannot credit the same money twice. The table is in `TENANT_TABLES`, so
the RLS audit covers it.

`recordPayment` writes the ledger row and moves the period in ONE transaction:
money taken without the days it bought, or days granted with no payment behind
them, would both be worse than the failure that interrupted them. It is the only
way onto a paid tier. Moving DOWN to the free tier stays open — a shop must
always be able to stop paying without asking permission.

**Payment is by link, confirmed by a person** (no auto-renewal). Confirmation is
`apps/api` `pnpm sub pay`, an operator script over SSH, not an HTTP endpoint: an
endpoint that grants paid time needs an authorisation model of its own, and
building that before it is needed is the cheapest way to get it wrong. A provider
added later calls the same `recordPayment` and writes the same rows.

## 8. Data integrity in the money path

- Amounts are `bigint` paise. `packages/domain` exposes a `Money` type; the linter
  forbids raw arithmetic on currency fields.
- Tax is computed per line, rounded once per line to the paise, then summed. The
  invoice total is the sum of rounded lines — never the rounding of a sum. Rounding
  differences are materialised into an explicit `round_off` field.
- The prototype derived tax by division (`total / (1 + rate/100)`), which yields
  repeating binary fractions in float. Integer arithmetic with an explicit
  half-up rule replaces it.
- **Prices may be quoted tax-inclusive or tax-exclusive**, switchable per invoice,
  item, store or org (`DATA_MODEL.md` §Price mode). In the inclusive case tax is
  derived by subtraction — `tax = gross − taxable` — which makes
  `taxable + tax == gross` exact by construction, so the customer's printed total
  never carries a rounding residual. The resolved mode is snapshotted onto every
  invoice line, because an issued document must not change when a setting does.
- Every invoice stores the `tax_rate_version_id` in force at its `event_time`, so a
  reprint or credit note years later uses the rate that actually applied. Necessary
  in practice, not theory: the slabs changed from {0,5,12,18,28} to {0,5,18,40} on
  22 September 2025.

### 8a. Money: cash is not profit (2026-09-13)

`apps/web/src/state/money.ts` follows money, not profit. It writes as little as
possible: money that came with a bill is read from the bill's tenders, a khata
payment from the khata, an expense from the expense list. Only movements with no
other record are `MoneyEntry` rows (`AppState.money`) — purchases, owner in/out,
transfers, counts, GST paid — append-only, undone by a `REVERSAL`. A purchase
appends `PURCHASE` stock moves in the same step, through `appendMoves`, so stored
stock balances stay exact.

Balances start at an opening count (`MoneyPlan.startedAt`). Records from that very
instant are already in the count, so only money entries may share it. Cashflow
money-in and money-out read all history; balances read only what was tracked.

The plan (`AppState.moneyPlans`, one per store, newest edit wins on merge) shares a
period's expected income out in order — GST first when `gstAsExpense`, each pot on
its expected (last three complete months) or typed amount, stock by percent of the
rest or a fixed sum, and what remains is free. Quarters and years are India's
financial year. The GST figure is an estimate the owner configures (A-018).

### 8b. A cost per marketplace (2026-09-23)

The same product costs a different amount on every platform: each marketplace
takes its own cut and ships its own way. One shop cost across all of them makes
the profit figure wrong on every platform at once.

`AppState.channelPrices` is a record per (platform, item): `costPaise` and
`retailPaise`, either of which may be `null`. **`null` is "no figure", not zero** —
`costOnChannel(state, item, channel)` falls back to the item's own cost, and the
row is deleted rather than stored as two blanks, so a cleared field cannot be read
later as "costs nothing on Meesho". The platforms themselves are a shop-owned list
(`settings.lists.channels`); a document written before this feature has none, and
`channelsOf` answers with an empty list rather than assuming three.

Nothing about this is on by default. The rows appear in the item editor, and the
extra spreadsheet columns are recognised, only for a store with `ecommerce` set —
otherwise `Meesho Cost` is an unknown column, as it was before.

Imported marketplace sales price their lines through `costOnChannel` for the
platform the file came from (`state/salesImport.ts`). The customer's total is
untouched: only the cost differs, because the total is what the marketplace
actually charged.

The record merges like any other — keyed `platform|itemId`, newest `updatedAt`
wins, the loser set aside — so two devices editing different platforms both keep
their figures.

### 8c. One product made of others (2026-09-23)

A shop that sells a gift set assembled from a jar and two lids has one product
with no stock of its own and two that have plenty. The till used to call the set
OUT and the shop lost the sale.

`AppState.recipes` is one row per made-up item — `{ itemId, parts: [{ itemId,
qty }] }` — behind `settings.productMapping`. `recipeOf` answers null while the
setting is off, so a recipe written and then switched off stops applying without
being deleted, and nothing that reads it has to remember the switch.

**Availability is the till's question, not the ledger's.** `stockOf` stays the
honest count of that item; `sellableOf` adds what the parts could make
(`min` over parts of `floor(have / per set)`). Inventory still values a set at
its own count — the parts are stock in their own right on their own rows, and
adding them would value the same goods twice. One level deep: a part that is
itself made of others is counted by its own stock, never expanded.

**A sale takes the shelf first, then the parts.** `drawFor` walks the bill's
lines holding back what an earlier line already took, so a bill for six does not
draw the shelf's three twice. What it decides is written onto the line as
`taken`, and the cancellation gives back exactly that — not what the recipe says
today, because a recipe edited between the sale and the correction would
otherwise return the wrong goods.

**Cost follows what was given up.** A unit off the shelf costs the item's own
cost; a unit made up out of parts costs the parts (Σ part cost × qty), which is
what the shop actually spent to fulfil it. One line can be both. Parts are
costed at their own cost even on a marketplace bill: a platform's cost belongs
to the thing sold there, not to what it was built from (§8b).

Short on parts as well, the sale still goes through and the parts go negative —
the same rule every other item follows. A till that refuses a customer standing
at the counter because a number in a database disagrees is the worse bug.

### 8d. Assembling ahead, and the Tools section (2026-09-23)

`assemble` turns parts into stock of the made-up item: one movement per part
out, one for the sets in, all sharing an `assemblyId` and the reason `ASSEMBLY`,
so a batch reads as one act from either end. Unlike a sale it REFUSES what the
parts cannot make — nobody is standing at the counter, and a shop cannot
assemble goods it does not have.

Assembling raises a valuation question the app must not answer by itself: a set
built from ₹160 of parts but carrying a ₹300 cost would inflate stock value by
₹140 a unit, every batch. The panel puts both figures on screen and offers one
click to value the item at its parts. Money changes because the owner said so.

**Tools** is a new top-level section for the jobs a shop does now and then,
kept out of the daily screens, which have to stay readable at speed. Its first
tool writes a bill for a sale that already happened, and the whole screen turns
on one distinction:

| | Tax invoice | Estimate |
|---|---|---|
| Invoice number | next in the store's series | none |
| Stock | moves | does not move |
| Khata, Sale, P&L, Money | counts, on the chosen date | absent |
| Stored | yes | **nothing is written** |
| The paper says | Tax Invoice, with the usual declaration | Estimate · not a tax invoice · not entered in the books |

A GST invoice number cannot be handed out for a document the books do not
contain, so the estimate has none — and its declaration is its own, because the
wording is what makes a paper an invoice. Both are built by the same cart, the
same `computeBill` and the same renderer; a second pricing path would be a
second set of numbers.

### 8e. One layout that fits a phone (2026-09-25, phase 1)

The app was built for a counter: billing spends 832px on its two side panels
before the product grid gets a pixel, Manage pairs a list with a 400px editor,
and Inventory is a seven-column table. None of that shrinks — it overflows. The
only media queries in `tokens.css` were for blur and motion.

`useNarrow()` (`lib/viewport.ts`) is the single source of truth: one
`matchMedia('(max-width: 820px)')`, read by WHOLE SCREENS, never by individual
panels — two panels measuring themselves separately is how a layout ends up
half in one shape and half in the other. It answers false where `matchMedia` is
missing, because the desktop layout works everywhere, just not comfortably.

820px, not 768: a landscape phone and a small window are the same problem, and
a tablet held upright is better served by the phone layout than by a desktop
one squeezed to nothing.

**Controls grow on a phone rather than shrink.** `--h-sm` goes 32 → 38,
`--h-md` 38 → 44: every one of these is pressed with a thumb, with a customer
waiting, and Apple asks for 44pt. Only padding gives, because 16px a side on a
360px screen is a tenth of the width. Inputs are pinned to 16px so mobile
Safari does not zoom into the page and leave it there.

**Billing becomes one column and a bar.** The products take the screen; the
bill and the totals — the same two components, not reimplementations — open in
a full-height sheet behind a bar that always says what is on the bill. The
payment sheet rises from the bottom, stacked, with the tender row wrapping so
the figure being typed is never clipped.

**On a phone the shop mark is the menu.** Which store, who is signed in,
whether the cloud has the shop, and the way out are all the same question —
*this shop, me* — and a 375px bar cannot carry them as four controls and still
leave room to move between screens. The cloud chip comes off the bar but its
words stay in that menu: a till that cannot tell you it is unsaved is a worse
till. The state itself rides the mark as a coloured dot, so green can be
ignored and anything else is the first thing you tap.

**Navigation on a phone is a menu, not a strip.** Eight screens will not fit
across a phone at a size anyone can hit, and a strip that scrolls hides most of
them behind a swipe nobody knows to make. The top bar shows where you are and
opens a list of everywhere else. Manage's seven inner sections do scroll, being
one level down and few enough to see.

**Every list-and-panel screen takes turns** (`components/Pane.tsx`). The list
fills the screen; picking something gives the panel the screen with a way back.
The hidden half is `display: none`, never unmounted — a half-typed editor must
survive a glance at the list, and a shop that loses a half-entered item twice
stops entering items.

**Rows of columns become blocks.** Inventory's seven columns put the margin
270px off the side of a phone; stacked, each figure carries its own label,
because the headings at the top of a table are no use once the rows are blocks.
The one table kept as a table is the sale list — six figures per bill, all
wanted together, and a screen reader should still be told it is a table — so it
scrolls sideways inside its own card.

**What is dropped is explanation, never data.** The scanner badge, the F4 key
cap and the paragraphs explaining how stock and margin are derived go on a
phone. Every figure stays. Where a hint names a gesture, it names the right one
— "Tap a day", not "Hover a day".

**A sheet rises from the bottom on a phone** and is centred on a laptop —
payment, catalogue import and e-commerce import all do it the same way, with
`env(safe-area-inset-bottom)` under the last control so nothing sits beneath the
home indicator.

**`minHeight: 0` is load-bearing.** A flex item will not shrink below its own
content without it, so the product grid's scroller never got a bounded height:
the column overflowed instead of scrolling and pushed the bill bar off the
bottom of the phone. One missing line made billing feel broken.

---

## 9. Scaling, staged and measured

Sizing: a busy shop writes ~100 bills/day. 100,000 shops is ~10M bills/day ≈ **115
writes/sec average**, perhaps 1,000/sec at the evening peak. Crucially, offline-first
means these arrive **batched on sync**, not as one request per keystroke. That is
comfortably one Postgres box.

| Stage | Tenants | Infrastructure | Rough cost |
|---|---|---|---|
| 0 | 0 – 1,000 | 1 app VM (4 vCPU/8 GB) + managed Postgres + Redis, India region | ₹8–12k/mo |
| 1 | 1k – 20k | 2–3 app VMs behind a load balancer, Postgres 8 vCPU/32 GB, read replica for reports, PgBouncer | ₹40–70k/mo |
| 2 | 20k – 100k+ | Partition hot tables by `org_id` hash, reports served from replica with nightly rollups, object storage for documents | measured |

Region: an India datacentre is required — Hetzner is ~180–220 ms from India with no
India region (a Mumbai launch was announced for July 2026, unverified). DigitalOcean
Bangalore or AWS ap-south-1 give sub-100 ms. Egress cost differs by an order of
magnitude between providers and should be watched. See ADR-006.

**Not adopted, deliberately:** Kubernetes, Kafka, ClickHouse, Elasticsearch, a service
mesh, or paid observability. Postgres full-text plus `pg_trgm` covers product search
to well past stage 1. Each of these gets reconsidered only when a measurement demands
it, and the measurement goes in the ADR.

---

## 10. Testing, because "bug free" is a claim that has to be earned

| Layer | Tool | What it proves |
|---|---|---|
| Money & tax | fast-check (property) | No paise is created or destroyed; client and server totals agree for any cart |
| Ledger | property | Debits equal credits; stock ledger sums to the projection |
| Tenant isolation | `tools/rls-audit.ts` in CI | Every table rejects cross-tenant read and write |
| Sync | integration | Replay, duplicate, out-of-order and partial-batch cases converge |
| API contracts | Zod + generated OpenAPI | Client and server cannot drift |
| Integration | Testcontainers Postgres, RLS on | Behaviour against a real database, not a mock |
| Offline UX | Playwright with `setOffline(true)` | Billing survives a dropped connection and reconciles |
| Print output | golden files | Receipts do not silently change |
| Load | k6 against `/sync/push` | Batch throughput at stage-1 sizing |

The property tests are the ones that matter. Money bugs are not found by
example-based tests, because the failing input is always the one nobody thought of.
