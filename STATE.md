# State — 2026-09-11

**One page. A summary, not a log.** New here? Read `docs/HANDOFF.md` first.

## Where the project is

A shop owner can **open an account, sign in, run a till, and have the whole shop
stored in their own cloud folder** — with staff who have real logins of their own
and can only reach what they are given.

`apps/web` (`:5175`) is a working seven-screen app — billing, inventory, khata,
sale history, P&L, manage, and a Dashboard that appears once there is more than
one store — driven by the real `@myshop/domain` engine. A sale flows end to end:
numbered from the store's invoice series, stock deducted through a ledger at the
right *location*, credit posted to the khata, profit into the P&L.

`apps/api` (`:5070`) serves accounts, sessions, staff and the shop document. Data
lives at `orgs/<orgId>/state.json` in B2, one folder per owner; the browser keeps
a write-through cache so a shop with no internet keeps billing, and reconnecting
uploads everything. Reconnect now reconciles instead of overwriting: each device
persists the last cloud revision it synced, and a reload while offline no longer
loses that offline work (`reconcileCache`, tested).

**Sign-in: email identity, password — and codes only where they prove the
inbox.** Account identity is the email address (migration 0007; it was a phone
number until 2026-09-10). The sign-in screen has two tabs — Sign in (email +
password, with a Forgot-password link) and New shop. 6-digit email one-time
codes are scrypt-hashed, 5-minute TTL, 5 tries then burned, 5 requests/hour,
60 s resend cooldown; correctly-unknown addresses, wrong codes and spent codes
all answer the same "not right" so no inbox can be enumerated. Codes travel by
`AUTH_OTP_CHANNEL` ("dev" prints them to the console — STUBS; "smtp" is
nodemailer but untested).
**Opening a shop spends a code, too:** signup asks shop + name + email, emails a
code, then the password — and `/api/auth/signup` (verified 2026-09-10) refuses
without a spendable code for that address, so the inbox is proven before the
account exists. **So does "Forgot password?":** a fresh code replaces the old
password (`/api/auth/reset-password`) and signs the owner straight in.

**A catalogue arrives by spreadsheet, and sales leave as one.** Manage → Items
has an Import that reads .xlsx or CSV, matches rows to items **by SKU**, and shows
what it will do — "3 new, 1 updated, 0 problems" — before anything changes. One
bad row refuses the whole file with line numbers, because a half-loaded catalogue
is worse than none. A column the file leaves out keeps its current value, so a
distributor's three-column price list cannot blank every HSN in the shop; opening
stock applies only to items that are new, because bulk-overwriting counts is how
a shop loses its inventory. A sample file and a column guide download from the
same panel. The .xlsx reader is ours (`lib/xlsx.ts`, a 3.8 KB lazy chunk over the
browser's own `DecompressionStream`) rather than ~400 KB of SheetJS.
Sale → Export now takes a **date range** with presets, exports one row per bill or
one row per item line, and writes **rupees** — the old month export wrote raw
paise, so ₹123.45 reached Excel as 12345 (HISTORY).

**It is starting to fit a phone.** `useNarrow()` is one media query at 820px that
whole screens read. On a phone the controls get taller rather than smaller, the top
bar keeps every tab by scrolling them, and billing becomes the product grid plus a
bar that carries the bill — which opens as a full sheet with the same bill and
totals panels the counter uses. Navigation on a phone is a menu
rather than a strip of tabs, every list-and-panel screen (Manage, Khata, Tools)
takes turns with a way back, and Inventory's columns become labelled blocks.
P&L, Money, Dashboard and sign-in are phone-shaped too: side panels stack,
rows of columns become blocks of labelled figures, and the sign-in artwork gives
way to the form. The import sheets rise from the
bottom like every other sheet. Every screen in the app now fits a 360px phone.

**Tools** is where the occasional jobs live. The first writes a bill for a sale
that already happened — you pick the date — and it is either a **tax invoice**,
which takes a number from the store's series, moves stock and counts in that
day's reports, or an **estimate**, which writes nothing at all and says so on its
face.

**One product can be made of others.** With Product mapping on (Shop settings),
an item carries a "Made of" list — a gift set is one jar and two lids. Selling one
takes what is on the shelf first and makes up the rest from its parts, so a set
with none in stock is no longer OUT at the till; it reads "0 + 4 from parts". The
bill records exactly what it took, so a cancellation gives back the right goods
even if the recipe changed since, and a made-up unit is costed at its parts.
Sets can also be built ahead — the parts become stock of the set itself.

**Marketplace sales come in by file, and each platform has its own cost.** Sales →
Import from e-commerce reads a seller PDF (Meesho, Flipkart, Amazon labels and
invoices) or a spreadsheet, and writes one bill per marketplace per day per store,
paid to the bank. The file itself is never stored. A store marked "sells on
marketplaces" (Manage → Stores) gets a cost and a price **per platform** on every
item, in the item editor and as extra columns in the catalogue spreadsheet; an
imported sale is costed at the platform it came from, and a platform left blank
falls back to the shop's own figures. Profit per platform is therefore the real
one, not one shop cost smeared across all of them.

**Subscription tiers ship with server-side enforcement.** Plans are a daily bill
allowance — Starter 100, Growth 500, Pro 1000, Scale 5000, Unlimited — counted in
Asia/Kolkata time and enforced on save (402 for new bills over the cap; the client
never decides). Manage → Plan shows usage and lets the owner upgrade. Prices are
placeholders (no payments yet).

**Tenant isolation is proven and now enforced on every push.** Postgres 17,
migrations applied, `tools/rls-audit.ts` green in CI as the unprivileged role.

**Money, not just profit (branch `feat/money`, not deployed).** A Money tab shows
what the drawer and bank hold from an opening count, cashflow by month / quarter /
financial year, stock purchases that add stock and take money together, and a
plan: GST set aside first (a toggle), pots on the shop's own 3-month average or a
typed amount, a stock budget, a reserve, free cash, and "safe to spend on stock
today". Owner only. TASKS P2.11; the GST figure is an estimate (A-018).

## What exists

- **`apps/web`** — seven screens. Scan *or* tap to bill, split tender, customer
  with address and note, permissions that actually hide UI, product images and
  shop logo on B2. Store switcher limited to the stores the session grants.
  Subscription surfacing: Pay is gated at the daily limit, the top bar and a
  banner explain a 402, and Manage → Plan shows usage and upgrades.
- **`apps/api`** — signup, login, logout, me, staff (list/create/amend), OTP
  (request/verify), and the
  shop document. Opaque session tokens in Postgres, scrypt passwords, per-org
  object-storage prefixes derived from the session and never from the client.
  Refuses to boot on a superuser connection.
- **`packages/domain`** — money as `bigint` paise, both price modes plus NONTAX,
  CGST/SGST split, price tiers, Rule 46(b) numbering, plan tiers + billing-day
  counting. **73 tests** (domain 68, web 5), plus **8 helper tests in `apps/api`**.
- **`packages/db` + `tools/`** — schema, 10 migrations, generated RLS policies, and
  TWO audits, both passing: `rls-audit` proves the database boundary, and
  `tenant-audit` proves the HTTP one against a live server (48 checks). The second
  is not optional — every shop's items, invoices, stock and khata live in object
  storage, where RLS has nothing to say.
- **`client/` + `server/`** — the frozen prototype on :5173/:5050. Four security
  defects fixed; the rest deliberately left, listed in `STUBS.md`.
- **`docs/`** — 35+ documents including 13 ADRs and 6 research notes.
- **Empty**: `apps/worker`, `apps/site`, `packages/{contracts,sync,ui,config}`.

## What is blocking

**1. The shop is one file, and that file has a measured ceiling.** A 3-line
invoice is ~1.1 KB; the document is refused at 8 MB, which is about **7,300
invoices — eight months at 30 bills a day** — and saves are sluggish (>3s) within
weeks. Raising the cap makes it worse. `packages/sync` (TASKS 20) is the fix and
is now the top priority. Until then the app warns from 60% and the refusal says
plainly that nothing is lost.

**2. A-003 (Rule 46(b)) is unverified.** CBIC fails TLS verification, confirmed
twice; certificate checking was not disabled to read it. ADR-005 — the entire
offline numbering scheme — rests on it. Needs a chartered accountant or the
Gazette.

## Risks worth naming

1. **Two devices editing at once, and a machine that dies offline.** (ADR-014 +
   2026-09-10): a save states the revision it replaces and a stale one is refused,
   so nothing is silently flattened, and reconnect now keeps and uploads offline
   work instead of adopting the cloud (the reload gap is closed). Recovery from a
   true two-way conflict is still "reload and lose your local edit" *on an
   explicit choice* until `packages/sync` can merge — nothing is lost silently.
2. **The app must never connect as a superuser.** RLS is inert for one, verified
   the hard way. The audit refuses to report anything if the role can bypass RLS.
3. **A-003 is load-bearing.** If multiple invoice series are not permitted as
   understood, offline billing is illegal as designed.
4. **Thermal printing untested** (A-011). A top cause of POS abandonment.
5. **The B2 application key has never been rotated.** It was committed once. Only
   the JWT secret was replaced. This is the owner's to reissue in Backblaze.
6. **Scale across tenants is unmeasured.** The 115 writes/sec figure is an
   estimate, not data. Per-shop scale now *is* measured — see blocker 1.
7. **Full audit completed 2026-09-10** (`docs/AUDIT-2026-09-10.md`): 3 critical,
   11 high, 12 medium, 10 low. Top items: server validates no money (C-3), no
   SIGTERM handler (C-2), no Dockerfile (C-1), XSS→token theft via localStorage
   (H-1), cashier gets full shop document (H-5), no backups (H-8). 26 tasks
   created in TASKS.md §P0.6.

## Next

Before anything else: audit TASKS 43–44 (server-side money validation, SIGTERM
handler) — these are prerequisites for any production deployment. Then
`packages/contracts` (Zod schemas shared by client and server), the domain endpoints
in `apps/api` with **server-side total recomputation** (TASK 43), plan *prices and
payments* (daily-ceiling enforcement is done), and `packages/sync` which closes
blocker 1.

```bash
pnpm -r typecheck && pnpm --filter @myshop/domain test && \
  pnpm --filter @myshop/web test && pnpm --filter @myshop/api test && \
  pnpm --filter @myshop/db rls-audit && pnpm --filter @myshop/tools tenant-audit
```

(The tenant audit needs the API running: `pnpm --filter @myshop/api dev`.)
