# Handoff

**Read this first.** It exists so anyone — a person or another AI tool — can pick
this project up without the conversation that produced it.

Last updated: 2026-09-09.

---

## 1. What this is

A multi-tenant SaaS platform for Indian retail shops: billing/POS, inventory, khata
(credit ledger), P&L, with staff permissions and multi-store support. Target scale
is 100,000+ tenant businesses on lean infrastructure.

There are **two codebases in this repository, on purpose**:

| | What | Status |
|---|---|---|
| `client/` + `server/` | The original single-store POS prototype | **Frozen.** Reference only. Still runs |
| `apps/` + `packages/` | The multi-tenant rebuild | Active development |

The prototype is kept because it encodes real retail domain knowledge (thermal
receipts, Excel ledgers, expense tracking). It is not being extended. See
`DECISIONS/ADR-001`.

---

## 2. ⚠️ Designed vs built — read this before trusting any other document

**The design documents describe the target system, not the current code.** They
are specifications, not descriptions. `ARCHITECTURE.md` and `SYNC_PROTOCOL.md`
still describe more than exists.

### Built, running, and verified

| Thing | Where | Evidence |
|---|---|---|
| Money & tax engine | `packages/domain` | **63 tests.** Both price modes, NONTAX, CGST/SGST, tiers, Rule 46(b) |
| Billing/POS UI | `apps/web` | :5175. Scan or tap, wholesale tiers, split tender |
| Inventory, Khata, Sale, P&L, Manage, Dashboard | `apps/web/src/screens` | Working |
| Multi-store: shared or separate stock | app + `packages/db` | Verified live: 48 → 45 on a shared pool, separate untouched |
| Accounts, sessions, staff | `apps/api` + Postgres | Signup, login, staff with their own logins, permissions and store access from the session |
| Shop data in the owner's cloud folder | `apps/api` + B2 | `orgs/<orgId>/state.json`. Verified by wiping local storage and reloading |
| Postgres schema + migrations | `packages/db` | 7 migrations, applied |
| **Tenant isolation** | `packages/db/src/rls.ts`, `tools/rls-audit.ts` | **Audit passes, in CI on every push, as a NOSUPERUSER role** |
| CI | `.github/workflows/ci.yml` | Typecheck, tests, RLS audit against a real Postgres |
| Frozen prototype | `client/`, `server/` | :5173 + :5050 |

### Built but thin — do not mistake these for finished

| Thing | What is actually true |
|---|---|
| Cloud storage | The whole shop is **one JSON document**, read and written whole. No merge, no partial update: **two devices editing at once means last writer wins.** `packages/sync` is what replaces it |
| `apps/api` | Accounts and the state document only. **No domain endpoints** — items, stock and invoices are computed in the browser, so nothing recomputes a total server-side yet |
| Local storage | `localStorage`, as a write-through cache. SQLite/OPFS is still a stub |
| Staff invites | You set the person's first password and tell them. There is no invite link |
| `state.staff`, `currentStaffId` | Dead fields kept only because saved v8 documents carry them. Nothing reads them for access |

### Specified but NOT built at all — these directories are empty

`apps/worker`, `apps/site`, `packages/contracts`, `packages/sync`,
`packages/ui`, `packages/config`.

So the following exist **only as documents**:

- **The sync protocol** (`SYNC_PROTOCOL.md`) — zero lines of code, and the
  single biggest gap in the product
- **Most of the HTTP API** (`API.md`) — accounts and state exist; the domain
  endpoints do not
- **Offline SQLite/OPFS replica** — `localStorage` instead
- E-invoicing, WhatsApp sharing, catalog builder, thermal printing


## 3. Read in this order

1. `CLAUDE.md` — the hard rules (money is integer paise, RLS is the tenant
   boundary, the server never trusts client totals). **Follow these.**
2. `STATE.md` — one page, where things stand
3. `TASKS.md` — what is open
4. `docs/CODEMAP.md` — what each file actually does
5. `docs/ASSUMPTIONS.md` — **what is unverified.** Read before touching tax or
   invoice numbering
6. `docs/HISTORY.md` — mistakes already made here. Cheaper to read than to repeat

Then, as needed: `ARCHITECTURE.md`, `DATA_MODEL.md`, `PRODUCT_SPEC.md`,
`PERMISSIONS.md`, `SYNC_PROTOCOL.md`, `API.md`, `SECURITY.md`, `TESTING.md`,
`DESIGN_SYSTEM.md`, `GLOSSARY.md` (domain terms: khata, HSN, GSTIN, kirana, lakh),
`ROADMAP.md`, `DECISIONS/` (12 ADRs), `RESEARCH/` (5 notes).

---

## 4. Running it

```bash
pnpm install          # workspace: apps/*, packages/*, tools
make verify           # typecheck + 47 domain tests + RLS audit (audit skips loudly)
```

| Port | What | Start |
|---|---|---|
| **5175** | **The new app** | `pnpm --filter @myshop/web dev` |
| 5173 | Frozen prototype (web) | `npm --prefix client run dev` |
| 5050 | Frozen prototype (API) | `npm --prefix server run dev` |

The prototype is npm-managed; the platform is pnpm-managed. `pnpm-workspace.yaml`
deliberately excludes `client/` and `server/` so the two never collide.

**A common confusion:** the new design is on **5175**. Port 5173 serves the old
prototype and looks completely different (dark green, has a login screen).

Environment: Node v20.11.1 (platform targets 22+), pnpm 11. **No Docker, no
Postgres.** Fixes in `docs/RUNBOOKS/local-setup.md`.

---

## 5. What is verified, and what is only assumed

This project distinguishes the two deliberately. `docs/ASSUMPTIONS.md` is the
register; the short version:

**Verified against a primary government source:**
- GST rate slabs are **{NIL, 5%, 18%, 40%}** since GST 2.0 — quoted from the GST
  Council's own press release (`RESEARCH/005`)

**NOT verified — do not treat as fact:**
- **A-003, Rule 46(b) invoice numbering.** Six secondary sources agree, but CBIC's
  site fails TLS verification (confirmed twice). **ADR-005 — the whole offline
  numbering scheme — rests on this.** Certificate verification was deliberately not
  disabled to read it
- **A-004**, whether gaps in a device's invoice series are acceptable. No source at
  all. Needs a chartered accountant
- **A-002a**, the 22 Sep 2025 effective date — absent from the primary source
- **A-011**, ESC/POS thermal printing over WebUSB — untested on real hardware, and
  printer trouble is a top cause of POS abandonment

---

## 6. The invariants that must not be broken

From `CLAUDE.md`. Anything violating these is a bug, not a style choice:

1. **Money is `bigint` paise.** Never a float, never a JS `number` for currency
2. **The server recomputes every amount.** A client total is a checksum to compare
   against, never a value to store
3. **Discount is applied before tax is extracted** — verified: doing it the other
   way overstates tax by ₹0.95 on a ₹240 line with a ₹20 discount
4. **Stock is the sum of an append-only ledger**, never a stored counter
5. **A khata balance is the signed sum of entries**, never a stored number
6. **Rates are time-versioned rows**, never hardcoded constants
7. **Every tenant table carries `org_id` and an RLS policy.** No exceptions
8. Financial records are append-only; corrections are reversing entries

---

## 7. Suggested next steps

In dependency order:

1. **Install Postgres** (`brew install --cask docker`, or `postgresql@17`). Then
   `make migrate` and **run `tools/rls-audit.ts` for the first time.** Expect it to
   find bugs — it has never executed
2. **Close A-003** with a chartered accountant or the Gazette, before writing any
   more invoice-numbering code
3. **`packages/contracts`** — Zod schemas shared by client and server
4. **`apps/api`** — Fastify, session auth, `withOrg()` per transaction
5. **`packages/sync`** — the outbox/pull engine in `SYNC_PROTOCOL.md`
6. Replace `apps/web`'s `localStorage` with a real SQLite/OPFS replica

---

## 8. If you are an AI tool picking this up

- **Do not trust a design document as a description of the code.** Check §2, or
  read the file
- `docs/STUBS.md` lists everything fake or unfinished, including in the prototype
- The prototype has known defects that are *deliberately* unfixed (plaintext PINs,
  role baked into a 30-day JWT). They are recorded in `STUBS.md`. Do not "fix" the
  prototype without reason — ADR-001 freezes it
- When you find something wrong with an earlier belief, add it to `docs/HISTORY.md`.
  That file has already saved real time
- Record anything you fake in `docs/STUBS.md` at the moment you fake it
- Regulatory claims need a government source and a fetch date in `docs/RESEARCH/`,
  or an entry in `docs/ASSUMPTIONS.md`. Do not invent a rate, a rule, or an endpoint
