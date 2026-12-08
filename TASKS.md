# Tasks

Status: `TODO` · `WIP` · `DONE` · `BLOCKED`

---

> Orientation for anyone new: `docs/HANDOFF.md`. It separates what is built from
> what is only designed — the design documents alone will mislead you.

## P0 — Must happen before any platform code

| # | Task | Status | Note |
|---|---|---|---|
| 1 | Commit the prototype + `.gitignore` to git | DONE | |
| 2 | Rotate the B2 key and JWT secret | PARTLY DONE | **JWT secret rotated** (it was the published constant). **The B2 key is NOT rotated** — it is your Backblaze credential to reissue |
| 3 | Verify A-002 (GST slabs) against a government source | DONE | Verified against the GST Council's own PIB release. Effective date (A-002a) and precious-metal rates (A-002b) remain secondary — see `RESEARCH/005` |
| 4 | Verify A-003 (Rule 46(b)) against a government source | BLOCKED | CBIC's rules site fails TLS verification — confirmed twice. Cert verification was not disabled to read it. Route: a CA with a paid database, or egazette.gov.in. Does not block `packages/domain` |
| 5 | CA sign-off on A-004 (series gaps) | TODO | Blocks launch, not development |

## P0.5 — Documentation

| # | Task | Status | Note |
|---|---|---|---|
| 5a | Full documentation set (20 docs) | DONE | Product spec, permissions, sync protocol, API, security, testing, glossary, roadmap, research 003/004 |
| 5b | Validate ESC/POS printing on real Indian thermal printers | TODO | A-011. Blocks M4; most common cause of POS abandonment |
| 5c | Recheck WhatsApp pricing before fixing subscription price | TODO | A-010. Meta changes billing 1 Oct 2026 |

## P0.6 — Audit findings (2026-09-10, `docs/AUDIT-2026-09-10.md`)

Before any production deployment. Cross-referenced with CLAUDE.md rules.

| # | Task | Severity | Status | Note |
|---|------|----------|--------|------|
| 43 | Server-side monetary validation: reject `PUT /api/state` if invoices don't satisfy `total === taxable + tax + roundOff` | CRITICAL | TODO | CLAUDE.md rule entirely unimplemented. C-3 in audit |
| 44 | SIGTERM/SIGINT handler: `server.close()` + `sql.end()` with 30s timeout | CRITICAL | TODO | In-flight requests dropped, connections leaked. C-2 in audit |
| 45 | Invite-by-link flow: never create membership for unverified email | HIGH | TODO | Any staff role can block any email address forever. H-2 in audit |
| 46 | XSS hardening: disable SVG upload or serve as `attachment`; add `nosniff` + CSP; consider httpOnly cookie sessions | HIGH | TODO | Stored XSS can steal localStorage token. H-1 in audit |
| 47 | CORS allowlist: replace `*` with actual app origin | HIGH | TODO | H-3 in audit |
| 48 | Superuser guard hardening: `await` probe before `listen()`; refuse `rolbypassrls`; hard-exit on probe error | HIGH | TODO | H-4 in audit |
| 49 | Permission enforcement on shop document: gate sensitive reads/writes on role/permission | HIGH | TODO | Cashier gets full cost/P&L/khata. H-5 in audit |
| 50 | Append-only enforcement: `REVOKE UPDATE, DELETE ON audit_log FROM myshop_app` | MEDIUM | TODO | M-7 in audit |
| 51 | Audit log writes: implement INSERT for login, session, role changes | MEDIUM | TODO | Table exists but is never written to. M-9 in audit |
| 52 | Rate limiting: per-IP token bucket + lower body cap on auth routes | MEDIUM | TODO | M-1 in audit |
| 53 | Timing oracle: run dummy scrypt when user not found | MEDIUM | TODO | M-2 in audit |
| 54 | Zod schema for `PUT /api/state` envelope | MEDIUM | TODO | Blocks on `packages/contracts`. M-3 in audit |
| 55 | Invoice sandbox: add `sandbox="allow-modals allow-print"` to srcDoc iframe | MEDIUM | TODO | M-4 in audit |
| 56 | Escape quotes in `bill.ts` `esc()` function | MEDIUM | TODO | M-5 in audit |
| 57 | Add CSP header to `apps/web` | MEDIUM | TODO | M-6 in audit |
| 58 | RLS on `sessions` (via `app.user_id`) and `orgs` tables | MEDIUM | TODO | M-8 in audit |
| 59 | Dockerfiles for `apps/api` and `apps/web` | HIGH | TODO | C-1 in audit |
| 60 | Structured logging (pino) + error tracking | HIGH | TODO | H-6 + H-7 in audit |
| 61 | Backup system: PITR + WAL archiving + tested restore | HIGH | TODO | H-8 in audit. Ties to TASKS 29 |
| 62 | CI: add lint step, `pnpm audit`, tenant audit in integration job | HIGH | TODO | H-10 + M-10 + M-11 in audit |
| 63 | Deploy pipeline: build + push + deploy on `main` | HIGH | TODO | H-9 in audit |
| 64 | Per-tenant object storage quota | MEDIUM | TODO | M-12 in audit |
| 65 | DB statement timeout + connection pool close on shutdown | LOW | TODO | L-10 in audit |
| 66 | Schema hardening: `CHECK` on `failed_login_count`, FK on `sessions.org_id` | LOW | TODO | L-8 + L-9 in audit |

## P1 — Foundation (the boring parts that make the rest safe)

| # | Task | Status |
|---|---|---|
| 6 | pnpm workspace + strict tsconfig + Vitest (Biome/Turbo still TODO) | WIP |
| 7 | `packages/domain`: `Money`, rounding, tax engine, property tests | DONE | 63 tests, both price modes plus NONTAX |
| 8 | `packages/db`: Drizzle schema + migrations | DONE |
| 9 | RLS policies + `tools/rls-audit.ts` | **DONE — audit passes.** Found and fixed two real bugs on first run |
| 10 | `packages/contracts`: Zod schemas, generated OpenAPI | TODO |
| 11 | `apps/api`: session auth, `SET LOCAL app.org_id` per transaction | **MOSTLY DONE** — signup/login/logout/me/staff, opaque sessions in Postgres, org-scoped object storage, superuser refused at boot. Plain `node:http` rather than Fastify (no need yet). Remaining: the rest of the domain endpoints |
| 12 | CI: typecheck, unit, **RLS audit** on a real Postgres service | DONE — `.github/workflows/ci.yml`. Lint (Biome) and Testcontainers integration still TODO |
| 13 | Local Postgres | DONE — native `postgresql@17`, no Docker needed. Redis still TODO |

## P2 — The product spine

| # | Task | Status |
|---|---|---|
| 14 | Org / store / membership model + sign-in | DONE — signup/sign-in/sign-out working, permissions AND store access from the session, staff are real accounts. **Invite flow** (send a link rather than set their password) still TODO |
| 15 | Item catalogue, stock ledger, `stock_levels` projection | TODO |
| 16 | Invoice series, block allocation, issuance (server side) | TODO |
| 17 | Billing endpoint with **server-side total recomputation** | TODO |
| 18 | `packages/ui` tier-1 components + tokens | TODO |
| 19 | `apps/web`: POS screen, keyboard-first | DONE — plus inventory, khata, P&L and split-tender payment, product images + shop logo on B2 via the desktop mirror server (A-012 superseded). Persists to localStorage; SQLite/OPFS still TODO |
| 19a | `apps/web`: sale history + bill documents | DONE — Sale tab (one row per transaction, expandable items/qty, per-bill view/download/print of the billed tax basis, nearest-rupee vs exact toggle on billing, monthly CSV export). Stub: export is CSV not .xlsx, download is HTML not PDF (see STUBS.md) |
| 20 | `packages/sync`: outbox, push/pull, idempotent replay | **TODO — now the top priority.** Measured: the one-file shop refuses to save at ~7,300 invoices (8 MB) and is sluggish long before. A shop at 30 bills/day hits it in ~8 months. The app warns from 60% but this is the ceiling on the whole product |
| 20a | Replace A-012: server-held B2 key, out of the browser bundle | DONE — `apps/api` is a single-user desktop upload/mirror server; the browser POSTs to it and never touches B2 (A-012 superseded 2026-09-09, see HISTORY). Production-grade (sessions, org scoping) lands with task 11 |
| 21 | Offline E2E: Playwright with the network cut mid-bill | TODO |


## P2.5 — Multi-store (designed 2026-09-09, see `docs/MULTI_STORE.md`, ADR-013)

Stock is physical: it sits in a *location*, which is not the same thing as the
*store* it is billed at. Two stores pointing at one location share inventory; two
locations keep it separate. No mode flag — same mechanism, different mapping.

| # | Task | Status | Note |
|---|---|---|---|
| 28a | Stores + locations in the app model | DONE | `packages/db` followed in migration 0004 |
| 28b | Re-grain stock onto `location_id` | DONE | App and **`packages/db`** both. Migration 0004 adds `stock_locations`, moves the ledger and the projection onto `location_id`, and keeps `store_id` as nullable reporting |
| 28c | Seeded one-and-one, v5→v6 migration | DONE | Verified: history tagged, nothing lost |
| 28d | Store switcher; `stockOf(location, item)` | DONE | Switcher hidden when there is one store |
| 28e | Manage → Stores & stock | DONE | Plain-language question; series-collision guard |
| 28f | `store_items` overrides + resolution step | DONE (model) | No UI to edit overrides yet |
| 28g | Transfers as two linked ledger rows | DONE | UI appears once a second location exists |
| 28h | Per-store and consolidated reporting | DONE | Dashboard appears only with >1 store; sums, recomputed ratios, location-deduplicated stock, GST by registration |

| 28i | Per-employee store access | DONE | `StaffMember.storeIds`; null = every store |
| 28j | Store GSTIN + cross-GSTIN transfer guard | DONE | Refused, not recorded untaxed (`RESEARCH/006`) |
| 28k | Cross-GSTIN transfer as a taxable supply | TODO | Needs a tax invoice, GST and e-way bill. Currently refused |

Not covered: in-transit stock, franchise settlement, per-state e-way bill thresholds.

## P2.55 — Accounts in the app

| # | Task | Status | Note |
|---|---|---|---|
| 37 | Sign-in / sign-up screen | DONE | Email + password, or a 6-digit email one-time code. Signup walks shop→name→email→code→password; a code is spent before the account exists. Sign-in panel has a Forgot-password path: email OTP → new password → signed in |
| 37a | Email is the account identity | DONE | 2026-09-10: phone→email (migration 0007). See HISTORY. Customer phone stays in the data model |
| 37b | Email OTP sign-in: request/verify + abuse limits | DONE | 6-digit scrypt-hashed codes, 5-min TTL, 5 attempts then burned, 5/hour, 60s cooldown; dev channel prints the code (STUBS) |
| 37c | SMTP delivery channel (`AUTH_OTP_CHANNEL=smtp`) | TODO | Code written, untested against a live mailbox; needs a secrets.json entry and a test send |
| 38 | Local store keyed per organisation | DONE | Was one global key — a genuine cross-owner leak |
| 39 | Permissions from the session, not local staff | DONE | A new owner was locked out of their own billing screen |
| 40 | New shops start empty, with their real name | DONE | Sample data is offered, not imposed |
| 41 | Staff sign-in against server accounts | DONE | `Manage → Staff` reads and writes real accounts (`GET/POST/PATCH /api/staff`). Impersonation removed. Invite-by-link still TODO |
| 42 | Shop data in the owner's cloud folder | DONE | `orgs/<orgId>/state.json`; local is a write-through cache so billing survives an outage, flushed on reconnect. **Reload-offline gap closed 2026-09-10:** reconnect no longer adopts the cloud over the cache — each device persists its last-synced revision + a dirty flag and reconciles (keep/push or conflict) instead of overwriting |

## P2.6 — Shop-controlled lists

| # | Task | Status | Note |
|---|---|---|---|
| 34 | Categories, units, expense categories editable in Manage → Lists | DONE | Rename carries every row; removing one in use is refused |
| 35 | `unit` on items, chosen from the shop's list | DONE | Existing items migrated to `PCS` |
| 36 | Deliberately NOT editable: GST slabs, payment methods, roles | DONE (by design) | A slab is law; a payment method carries behaviour; permissions hang off roles |

## P2.7 — Subscription (2026-09-10)

The daily bill allowance is enforced SERVER-side on save; the client only stops
offering what the server would refuse. `docs/ARCHITECTURE.md` §7b.

| # | Task | Status | Note |
|---|---|---|---|
| 31a | Tier catalogue in `@myshop/domain` (100/500/1000/5000/unlimited) | DONE | `packages/domain/src/plans.ts`; unknown plans fall back to Starter |
| 31b | Billing-day counting (Asia/Kolkata, `eventTime`) | DONE | `packages/domain/src/billingDay.ts`; unit-tested around midnight |
| 31c | Migration 0006: `free`→`starter`, DEFAULT `starter`, tier CHECK | DONE | Applied; `tenancy.ts` follows |
| 31d | Tier on the session (`Caller.planId`), re-read per request | DONE | `apps/api/src/accounts.ts` |
| 31e | 402 enforcement on `PUT /api/state` (new-bills-only rule) | DONE | Over-limit shops may still edit items/settings |
| 31f | `GET/POST /api/plan` (+ usage in every state reply) | DONE | Owner-only upgrade; read open to staff. Smoke-tested end-to-end |
| 31g | Client: plan state, Pay gate, limit banner, Manage → Plan tab | DONE | Bills stay local at 402; resets at midnight |
| 31 | Billing/subscription + plan enforcement | WIP | **Enforcement + tiers done.** Real prices, payments and reminders still TODO — see `STUBS.md` (prices are `null` placeholders) |

## P2.8 — Getting data in and out (2026-09-11)

A shop with four hundred items will not type them. `docs/ARCHITECTURE.md` §7c.

| # | Task | Status | Note |
|---|---|---|---|
| 32a | CSV reader/writer in `@myshop/domain` | DONE | `csv.ts`; delimiter sniffing, BOM, quoted newlines, spreadsheet-formula defusing. 26 tests |
| 32b | .xlsx reader with no dependency | DONE | `apps/web/src/lib/xlsx.ts` over `DecompressionStream`; 3.8 KB lazy chunk vs ~400 KB SheetJS. Tested against real openpyxl and shared-strings files |
| 32c | Import planner (match by SKU, preview, refuse on any bad row) | DONE | `apps/web/src/lib/importItems.ts`; 33 tests |
| 32d | Import panel + sample file + column guide | DONE | Manage → Items → Import |
| 32e | Sales export by date range, bills or line items, in rupees | DONE | `apps/web/src/lib/salesExport.ts`; 21 tests |
| 32f | Import parties (customers) the same way | TODO | Same planner shape; khata opening balances need thought — they are money, so they need a ledger entry, not a column |
| 32g | Export inventory and khata | TODO | Reuse `toCsv`; inventory wants current stock per location |
| 32h | Import stock as a receipt, not an overwrite | TODO | The import deliberately never moves stock. A purchase/receipt file would post movements with a reason, which is the honest way to do it |

## P2.9 — Found while deploying (2026-09-11)

| # | Task | Status | Note |
|---|---|---|---|
| 33a | Production API URL in a committed file, not a deploy command | DONE | `apps/web/.env.production`; a build without it fell back to localhost and took live sign-in down (HISTORY) |
| 33b | Local development writes to the same B2 bucket as production | DONE | `shopdb-dev` created, local `.env` moved, ten local orgs' objects copied across. The API now refuses to start outside production unless the bucket ends in `-dev` |
| 33c | `VITE_API_URL` missing should be a build failure, not a localhost fallback | TODO | The fallback is what made 33a silent. `apps/api` already crashes on missing config; the client should too, in a production build |
| 33d | Item list gives no sign that an item is priced at billing | TODO | An ask-at-billing item shows ₹0.00 beside real prices and reads as a mistake |

## P2.10 — Removing the document size ceiling (2026-09-11)

A flat 8 MB ceiling gives Starter 64 days of history, Growth 13, Pro 6 and Scale
**1.3**. Measured: a 3-line kirana bill is ~1.3 KB. Raising the constant cannot
work — a save costs the server ~4x the document size and the API parses the
stored copy too, so 64 MB is one concurrent save on a 961 MB box. The document
has to stop growing instead. `docs/ARCHITECTURE.md` §7d.

| # | Task | Status | Note |
|---|---|---|---|
| 34a | Materialise stock and khata balances | DONE | `state/balances.ts`; `appendMoves`/`appendKhata` are the only ways in |
| 34b | Replay property test | DONE | 120 ops x 8 seeds, checked every step; net verified by sabotaging `adjustStock` |
| 34c | One migration door for local AND cloud | DONE | `adoptDocument`; the cloud path never migrated at all before |
| 34d | Heal drifted balances on adoption | DONE | Covers a tab on an older build writing during a deploy |
| 34e | Remove the storage warning UI | DONE | The plan's daily-bill banner stays; it is a different thing |
| 34f | Move invoices into append-only blocks | TODO | `orgs/<id>/ledger/<n>.json`, ~2,000 bills each, written once |
| 34g | Move stock moves, khata entries and expenses out too | TODO | Stock moves are the highest volume — roughly 3x invoices |
| 34h | Sales/P&L/Dashboard/export load blocks on demand | TODO | All are already date-ranged, so they fetch only what the range touches |
| 34i | Migrate existing shops, verifying before replacing | TODO | v10 -> v11; B2 versioning keeps the old document, so it is reversible |
| 34j | Drop the 8 MB constant to a corruption guard | TODO | Only once the live document is bounded by shop size, not age |

## P2.11 — Subscription needed for continued service (2026-09-11)

`orgs.plan` was a label: `POST /api/plan` granted any tier, including unlimited,
for free. `docs/ARCHITECTURE.md` §7f.

| # | Task | Status | Note |
|---|---|---|---|
| 35a | Derive status from a clock, not a stored label | DONE | `domain/subscription.ts`; 25 tests incl. leap years, month-end and the IST boundary |
| 35b | Free tier capped to a demo | DONE | Starter 100 -> 10 bills/day |
| 35c | Migration 0009: period, status, append-only ledger | DONE | UPDATE/DELETE refused by trigger; `(provider, provider_ref)` unique so a webhook retry cannot double-credit |
| 35d | Enforce at `PUT /api/state`, shape-aware | DONE | Refuses only saves that add bills; read/export/khata payments untouched |
| 35e | Close the free-upgrade hole | DONE | `setOrgPlan` refuses paid tiers with 402; `recordPayment` is the only way up |
| 35f | Operator CLI for manual confirmation | DONE | `pnpm --filter @myshop/api sub list|show|pay|refund` |
| 35g | Client tells a lapse apart from a spent allowance | DONE | Both arrive as 402; "resets at midnight" would be a promise that never comes true |
| 35h | Renewal notice in-app before the period ends | TODO | `daysRemaining` is already on every state reply |
| 35i | Email reminders at T-7, T-1 and on lapse | TODO | Resend is already wired for OTP |
| 35j | Payment links | TODO | UPI deep link + QR needs only a VPA in env; a provider plugs into the same `recordPayment` |
| 35k | Owner-facing billing history screen | TODO | The ledger is there; nothing renders it |
| 35l | Decide: should a lapse land on the free cap instead of zero? | TODO | Today a never-paid shop gets 10 bills/day and a lapsed one gets none. Deliberate, but worth revisiting |

## P3 — Modules

| # | Task | Status |
|---|---|---|
| 22 | Khata: parties, entries, balance projection, crypto-shredding | WIP — balances and credit sales work in the client; crypto-shredding needs the server |
| 23 | P&L, GST summary, day book | WIP — P&L per store + group Dashboard done; GST is grouped by registration on the Dashboard. Full GSTR-1 summary and day book still TODO |
| 24 | Expenses | DONE — entry on the P&L screen, categories from the shop's list, attributed to the current store. *Income* beyond sales is not modelled |
| 25 | Thermal print (ESC/POS via WebUSB) + PDF invoice, golden-file tests | TODO |
| 26 | Catalog builder + public storefront page | TODO — the marketing landing page (`apps/site`) is done and honest about what is not built; the per-shop catalog/storefront is the remaining half |
| 27 | WhatsApp invoice sharing (utility template ≈ ₹0.145/msg) | TODO |
| 28 | Multi-store: transfers, consolidated reporting | DONE — see P2.5 |

## P4 — Operations

| # | Task | Status |
|---|---|---|
| 29 | Backups: PITR + tested restore. **A restore that has never run is not a backup** | TODO — ties to audit TASK 61 |
| 30 | Structured logs, error tracking, per-tenant rate limits | WIP — login throttling done (ADR-015, per account, in Postgres). Structured logs, error tracking and per-tenant request limits still TODO — ties to audit TASKS 52, 60 |
| 31 | Billing/subscription + plan enforcement | WIP | Daily-bill-allowance tiers ARE enforced server-side (see P2.7, 2026-09-10). Remaining: real prices, payments, upgrade reminders |
| 32 | DPDP: consent notices, data export, erasure via crypto-shred | TODO |
| 33 | k6 load test against `/sync/push` at stage-1 sizing | TODO |

## Deferred, with the trigger that revives them

| Task | Revive when |
|---|---|
| E-invoicing / IRP integration | A tenant crosses ₹5 crore AATO |
| E-way bills | Wholesale/distribution customers |
| Elasticsearch | A tenant exceeds ~50,000 items (ADR-008) |
| Read replica | Report p95 exceeds 500 ms |
| Table partitioning | Any table exceeds ~100M rows |
| Kubernetes | Never, until a measurement says otherwise |

## P2.11 — Money: where cash comes from, goes, and what is free (2026-09-13)

Stages 1 and 2 built on `feat/money` (`apps/web/src/state/money.ts`, `screens/Money.tsx`).

- [x] Money in read from bill tenders (cash → drawer, UPI/card → bank, udhar → not yet), khata payments and expenses — no second copy of the books
- [x] Append-only money entries: stock purchase (adds stock too), owner in/out, other in, GST paid, drawer ↔ bank, count; undo is a reversing entry
- [x] Opening balance per store; drawer and bank balances; cashflow by month / quarter / financial year
- [x] "Paid from" on expenses and khata payments
- [x] Plan per store: income and each pot on **expected** (3-month average) or **typed**; GST-as-expense toggle (+ purchase GST, due day); stock by % of what is left or fixed; reserve; free cash; "does not fit" warning
- [x] Safe to spend on stock today; what falls due in 14 days
- [x] Merges across devices: entries like khata, plan newest-wins with the other set aside
- [x] `money.view` / `money.manage`, owner only by default
- [ ] Stage 3 — playground: what-if scenarios and a forecast from history
- [ ] Supplier credit (buying now, paying later) — today a part-payment records only what was paid
- [ ] Loans and EMIs as their own kind (today: "Other money in" and a pot)
- [ ] Balances are computed on read from bills + entries; materialise like stock/khata when a shop's history makes it slow (not measured yet)
- [ ] CA check of A-018 before the GST pot is described as anything but an estimate

## P2.12 — Marketplace sales, imported (2026-09-22)

Built on `feat/sales-import`. Sales → **Import from e-commerce**.

- [x] PDF door: pdf.js text with positions, fingerprints, rules as data; built-in formats for Meesho labels, Flipkart labels and Amazon invoices, written against real seller files (32 / 79 / 7 orders, nothing unread)
- [x] Spreadsheet door: CSV and Excel, columns found by whatever the marketplace calls them (Meesho, Amazon, Flipkart headings); rows marked cancelled/returned skipped
- [x] Reference sheet the owner can download, written as a real .xlsx (`lib/xlsxWrite.ts`, no library)
- [x] One bill per marketplace per day per store, dated that day, quantities added up, order numbers kept on the bill
- [x] Money to the bank (`MARKETPLACE` tender); stock down from the store's pool; an odd total split, not rounded
- [x] Sale date: each order's own day, or one date the owner picks (today to hand) — which also lets a report with no date column in at all
- [x] Unmatched SKUs asked once and remembered (`skuAliases`, merged like any record)
- [x] The same orders never taken in twice, whichever door they come through — the file itself is never stored
- [ ] Teach-the-format tool for PDFs none of the built-ins recognise
- [ ] Settlement: what the marketplace actually paid out, against these sales, with fees
- [ ] Returns after the sale (RTO on a later file) as reversing entries

## P2.13 — A cost per marketplace (2026-09-23)

Built on `feat/channel-pricing`. Shown only where the store sells online.

- [x] `channels` list on the shop (Meesho, Amazon, Flipkart to start, more can be added, renaming carries the figures)
- [x] `channelPrices` record: a cost and a price per platform per item, either one blank meaning "use the shop's"
- [x] Cost and price per platform in the item editor, saved on leaving the field, not on saving the item
- [x] The platform list is edited in Manage → Stores, under the marketplace switch — where the owner looks for it, not in Lists
- [x] `Meesho Cost` / `Meesho Price` columns in the catalogue spreadsheet, sample file and column guide; a blank column leaves a platform alone
- [x] The item sample and column guide download as real .xlsx workbooks (CSV where the browser cannot deflate), with a different figure per platform worked out from the row's own cost
- [x] The Import panel carries those figures into the shop — it read and previewed them, then dropped them (fixed with a panel-level test)
- [x] An imported marketplace sale is costed at that platform's cost (`costOnChannel`), so P&L per platform is right
- [x] Merged between devices like any record — newest wins, the loser set aside
- [ ] Platform fee/commission as its own figure, so the cost is not the place it hides
- [ ] Per-platform profit on the P&L screen, side by side

## P2.15 — One product made of others (2026-09-23)

Built on `feat/product-mapping`. Off unless Shop settings → Product mapping is on.

- [x] `recipes` on the shop document: what an item is made of, and how many of each
- [x] `sellableOf` — own stock plus what the parts can make; the till stops calling a set OUT when its parts are there
- [x] A sale takes the shelf first, then the parts, and writes what it took onto the bill (`taken`)
- [x] A cancellation gives back exactly what that bill took, even after the recipe changes
- [x] Cost follows what was given up: the item's own cost off the shelf, the parts' cost when made up, both on a mixed line
- [x] "Made of" editor in the item panel, saved as it is typed; nothing shown while the setting is off
- [x] Merged between devices like any record — one recipe per item, newest wins
- [ ] Nested recipes: a part that is itself made of others is counted by its own stock, not expanded
- [x] Assemble ahead: turn parts into stock of the set itself, as one movement pair, refused when the parts fall short
- [x] The valuation difference between a set and its parts shown at the moment of building, changed only by a click
- [ ] A warning at the till when a set is about to go negative on a part

## P2.16 — Tools (2026-09-23)

A section for the jobs a shop does now and then. Built on `feat/tools-and-assembly`.

- [x] Tools tab, one card per tool, room for more
- [x] Bill for an earlier sale: pick the date, the customer, what was sold and what was charged
- [x] Tax invoice — a real sale on that date: numbered, stock out, khata, and in every report
- [x] Estimate — nothing written, no number, no stock, and the paper says so in its title and its declaration
- [x] A customer who is not written down yet can be added from the tool, without losing the half-typed bill
- [x] Steps, a line table with amounts, quick Today/Yesterday, and the total always in reach
- [x] Items found by typing — name, SKU or barcode — instead of hunting a dropdown
- [ ] More tools: stock take, price-list print, customer statement

## P2.17 — Made to fit a phone (2026-09-25)

Built on `feat/mobile-phase1`. The app was counter-only: no layout breakpoints at all.

- [x] `useNarrow()` — one `matchMedia` at 820px, read by screens, not by panels
- [x] Phone sizes for the control tokens: taller buttons, tighter padding, 16px inputs so Safari does not zoom
- [x] Top bar: tabs scroll, the shop name truncates, the sync words and the staff name become the dot and the initials — with their meaning kept as labels
- [x] Billing: products take the screen, the bill and totals open in a sheet behind a bar that carries the count and the total
- [x] Payment sheet: rises from the bottom, stacks, and the tender row wraps instead of clipping the amount
- [x] Phase 2 — the list-and-panel screens take turns: Manage (items, stores, staff, settings), Khata, Tools
- [x] Top navigation is a menu on a phone, not a scrolling strip; Manage's inner sections scroll
- [x] The search bar drops the scanner badge and the instructions, and gains a Clear
- [x] Inventory's seven columns become labelled blocks; the sale table scrolls inside its card
- [x] Sweep at 375px: nothing off the edge on any screen
- [x] P&L: the statement stacks under the chart, top items become labelled blocks
- [x] Money: the movement rows are placed rather than reflowed, purchase lines stack
- [x] Dashboard: eight columns per store become a block of labelled figures
- [x] Sign-in: the artwork gives way to the form, which takes the screen
- [x] The billing scroll bug — a missing `minHeight: 0` left the grid unscrollable and pushed the bill bar off screen
- [x] The import sheets rise from the bottom and fill a phone; their preview rows stack
- [x] The phone bar is two controls: the shop mark (store, who, saved, sign out) and the screen menu
- [ ] Sign-in and the sheets that are still desktop-width (import, estimate preview)

## P2.18 — The phone layouts, rearranged rather than patched (2026-09-28)

Built on `feat/mobile-rearrange`. One contract: three zones, one column, one pinned bar.

- [x] Sale: the six-column table becomes a block per bill — date and number, then total and P&L — tapping opens the invoice
- [x] Inventory: the four figures share one line instead of wrapping into two half-rows
- [x] Khata: a customer search, because a shop with two hundred khata customers cannot scroll for one
- [x] Money: the seven action chips become one pinned bar — the purchase, and the rest behind More
- [x] Billing: the category chips fold into the search row, giving the grid back a row of height
- [x] Dashboard: four figures a store, not seven; the donuts become ranked lists a phone can read
- [x] Fixed in passing: `addParty` minted ids from `Date.now()` alone (HISTORY)
- [x] P&L on a phone: the chart and the statement stack instead of overlapping, four headline figures go two to a row
- [x] Item cost, retail and wholesale can be typed to the paisa — the boxes were reformatting every keystroke
- [x] Sale's export controls collapse to two buttons on a phone — Import sales, and a sheet for the dates and the download
- [x] Manage → Lists shows one list at a time on a phone; Shop settings stacks its form and its receipt preview

## P2.19 — The height a phone actually has (2026-09-28)

- [x] The shell, the sign-in screen and `body` ask for `100dvh`, with `100vh` first as the fallback
- [x] A test holds the two declarations and their order — the fallback must come first or an old engine gets no height at all
- [ ] Check on a real handset that the bill bar clears the URL bar, which an emulator cannot show

## P2.20 — The phone screens, tidied (2026-09-28)

- [x] Manage → Stores: the transfer form is one line on a phone until it is opened; the store list gets the screen back
- [x] Manage → Staff: an email no longer pushes the role chip off the card, and the count takes its own line so Add person keeps its size
- [x] Manage → Items: the heading and its buttons stop competing for one line
- [x] Manage: the Recovered tab is off the strip — the versions and `restoreRecovered` stay, a `TABS` entry brings it back
- [x] Dashboard: the group line on a phone names its figures instead of printing seven numbers with no headings
- [x] Money → Plan: the pots table is a block a pot on a phone, not 820px to swipe
- [x] P&L: the day's profit is drawn inside the day's revenue bar, in orange, with a legend and the share in the readout
- [x] The items sample sheet is offered on the item list itself, and leads on an empty catalogue
- [x] The item list downloads the shop's OWN items in the upload format — export, edit in Excel, load back
- [x] The bill carries the date and not the minute
- [x] The HSN column is off unless the shop turns it on (A-016 — ask the accountant)
- [x] A staff member's signature, set in Manage → Staff, printed over the signatory line on their bills
- [x] The API takes a `signatures` folder — the upload and the read rules now come from one list (apps/api/src/keys.ts)
- [x] A corrected bill prints as an ordinary bill — same date, same biller, same paper, its own number (HISTORY)
- [x] The landing page shows the product instead of describing it: four panes that bill, move stock, keep the khata and draw the profit
- [x] A bill can be taken off the books from Sales: out of the P&L, the dashboard and the day's takings, with the invoice and the reason kept
- [ ] Sales lists every bill this store ever issued while its totals obey the date range — the two disagree, and the list should follow the dates
- [ ] Signature: confirm with the shop whether a reprint should carry the ORIGINAL biller's signature (it does) or the current one
