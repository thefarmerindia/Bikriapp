# CLAUDE.md — operating rules for MyShop

**Read this, then `README.md`, then `STATE.md`, then `TASKS.md` at the start of every
session. Before writing code, state the goal and a 5-bullet plan, and wait for approval.**

---

## Project

A multi-tenant SaaS platform for Indian retail store owners: billing/POS, inventory,
khata (credit ledger), P&L, catalog, with multi-level staff access and multi-store
support. Target scale: **100,000+ tenant businesses** on lean infrastructure.

`client/` and `server/` are the **frozen single-store prototype**. They are the product
specification and UI reference. Do not build new features there. Do not delete them.
New platform code lives in `apps/` and `packages/`.

---

## Hard rules

### Money
- **Money is `bigint` paise. Never a float, never a `REAL`, never a JS `number`
  for a currency amount.** The prototype used floats; that is one of the reasons
  it is being replaced.
- Rounding is explicit, applied once at a defined point, and recorded in the row.
- Every financial record is append-only. Corrections are reversing entries, never
  `UPDATE`s. The books must replay to the same numbers.

### Tenancy
- **Every tenant-owned table carries `org_id` and has an RLS policy.** No exceptions.
- The application never writes `WHERE org_id = ...` as its isolation mechanism.
  Postgres RLS is the boundary; the app setting `app.org_id` is how it declares
  identity. Application filters are an optimisation, not a guarantee.
- A new table without an RLS policy fails CI. See `tools/rls-audit.ts`.

### Trust
- **The server never trusts a client-supplied monetary total.** It recomputes every
  amount from line items and its own price/tax tables, and rejects mismatches.
  The prototype trusted `req.body.grand_total`; that was an exploitable defect.
- Permissions are re-checked on every request from the database, never read from
  a long-lived JWT claim.
- No secret has a hardcoded fallback value. Missing config is a startup crash,
  never a silent default.

### Correctness
- TypeScript `strict` plus `noUncheckedIndexedAccess` across the repo.
- Zod validates every boundary: HTTP in, HTTP out, sync payloads, env vars.
- The pricing/tax/ledger engine is one package (`packages/domain`) used **unchanged**
  by the client and the server. If client and server can compute a different total for
  the same cart, that is a bug, and a property test must fail.
- Tests are written with the code, never "later".

### Facts
- Any regulatory or tax claim that drives a design decision needs a **government
  source URL and a fetch date** in `docs/RESEARCH/`, or an entry in
  `docs/ASSUMPTIONS.md` with a recheck date and an `// ASSUMPTION:` comment at the
  point of use.
- GST rates, HSN codes, lot sizes and tax slabs are **time-versioned rows**, never
  hardcoded constants. They changed in September 2025 and will change again.
- Anything stubbed, mocked or faked is recorded in `docs/STUBS.md` the moment it
  is created.
- Never invent an API endpoint, library function, or regulatory detail. If unsure,
  search. If still unsure, write it down as unknown.

### Data
- Raw imported data is immutable.
- Every record carries `event_time` (when it happened in the business) and
  `recorded_at` (when the system learned it). These are different, and reports
  that confuse them are wrong.
- Instrument joins use internal UUIDs, never a SKU, barcode or phone number.

---

## Session protocol

**Start:** read the four documents, identify the task and how it will be verified,
state a 5-bullet plan, stop for approval.

**During:** small commits, conventional prefixes (`feat:` `fix:` `docs:` `test:`
`chore:`). Work on a branch. Tests alongside code.

**End:** update `STATE.md` (keep it one page), update `TASKS.md`, update
`docs/ARCHITECTURE.md` if behaviour changed, add to `docs/HISTORY.md` if something
earlier was proved wrong, commit, and give the operator one command to verify.

**If out of context mid-task:** stop cleanly, write down honestly what is and is not
done, commit. Never overstate progress.

---

## Cost discipline

Default to free and local. Before proposing any paid service or heavy dependency,
write one line: what it costs, what it replaces, and what measurement showed it is
needed. No Kubernetes, Kafka, ClickHouse, or paid observability until a measured
constraint justifies it. A single Postgres box goes a very long way.

---

## Style

Plain English. Short sentences. If something is broken or incomplete, say so in the
first line. Never pad a summary to look productive.
