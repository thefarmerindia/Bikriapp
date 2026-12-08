# MyShop

A multi-tenant SaaS platform for Indian retail store owners: billing, inventory,
credit ledger (khata), P&L, and a shareable catalog — with multi-level staff access
and multi-store support.

**Start with [`docs/HANDOFF.md`](docs/HANDOFF.md)** — it says what is actually built
versus what is only designed, which the design documents alone will not tell you.

---

## What it is

One shop owner signs up, creates an *organisation*, adds one or more *stores*, and
invites staff with scoped roles. Everything they do — every bill, every stock move,
every rupee of credit — lands in an append-only ledger owned by their organisation
and invisible to every other organisation, enforced by the database itself.

## The three things that make it different

1. **The billing screen never waits for the network.** The shop's record lives in
   the owner's own cloud folder, but the device keeps a write-through copy, so a
   shop with no internet for four hours keeps billing and uploads on reconnect. Most
   Indian competitors either require connectivity or offer a desktop-only offline
   mode that does not sync well.

2. **Staff cannot see what the owner does not want them to see.** Margin, purchase
   price and P&L are permissions, not screens. The most common reason a kirana owner
   abandons billing software is a cashier seeing the buy price.

3. **Money is never a floating point number and is never overwritten.** Amounts are
   integer paise. Corrections are reversing entries. The books can always be replayed.

## Repository layout

```
apps/
  web/        ✅ The app. React + Vite. Seven screens, runs at :5175
  api/        ✅ Accounts, sessions, per-owner cloud storage. Node, runs at :5070
  worker/     ⬜ empty
  site/       ✅ The landing page. Plain HTML + CSS, no framework, runs at :5180
packages/
  domain/     ✅ Money, tax, pricing, invoice numbering. 63 tests.
              Runs unchanged on the device and on the server.
  db/         ✅ Drizzle schema, migrations, RLS policies — applied to Postgres
  contracts/  ⬜ empty — Zod schemas shared by client and server
  ui/         ⬜ empty — design tokens currently live in apps/web
  sync/       ⬜ empty — protocol specified in docs/SYNC_PROTOCOL.md
  config/     ⬜ empty
client/       🔒 Frozen prototype (web) — reference only, runs at :5173
server/       🔒 Frozen prototype (API) — reference only, runs at :5050
docs/         Architecture, research, decisions, assumptions, runbooks
infra/        Docker Compose
tools/        ✅ rls-audit.ts — the tenant-isolation gate. Passes; run it before shipping
```

Legend: ✅ built and working · ⬜ empty · 🔒 frozen.
`docs/HANDOFF.md` §2 explains why that distinction matters.

## The documents

Each fact lives in exactly one place. If two documents disagree, that is a bug.

**Orientation**

| Question | File |
|---|---|
| I am new here — where do I start? | `docs/HANDOFF.md` |
| What is actually built vs only designed? | `docs/HANDOFF.md` §2 |
| Where does each piece of code live? | `docs/CODEMAP.md` |
| Where is the project right now? | `STATE.md` — one page |
| What is still open? | `TASKS.md` |
| In what order, and why that order? | `docs/ROADMAP.md` |
| What do the domain words mean? | `docs/GLOSSARY.md` |
| What are the rules for working here? | `CLAUDE.md` |

**What we are building**

| Question | File |
|---|---|
| What does each module do? | `docs/PRODUCT_SPEC.md` |
| Who can do what? | `docs/PERMISSIONS.md` |
| What does it look like, and why? | `docs/DESIGN_SYSTEM.md` |

**How it works**

| Question | File |
|---|---|
| How does it fit together, and what is the maths? | `docs/ARCHITECTURE.md` |
| What are the tables and invariants? | `docs/DATA_MODEL.md` |
| How do offline devices reconcile? | `docs/SYNC_PROTOCOL.md` |
| What is the HTTP contract? | `docs/API.md` |
| What are we protecting, and from whom? | `docs/SECURITY.md` |
| Where does each owner's data live, and how separate is it? | `docs/TENANCY.md` |
| How do we know it works? | `docs/TESTING.md` |

**The record**

| Question | File |
|---|---|
| What should we fix, in what order? | `docs/AUDIT-2026-09-10.md` |
| Why was a choice made? | `docs/DECISIONS/ADR-NNN-*.md` (13 records) |
| What did the sources actually say? | `docs/RESEARCH/NNN-*.md` |
| What is unverified, and by when? | `docs/ASSUMPTIONS.md` |
| What is fake or stubbed? | `docs/STUBS.md` |
| What did we get wrong? | `docs/HISTORY.md` |
| What to do when it breaks | `docs/RUNBOOKS/` |

## Getting started

You need Node 20+, pnpm, and Postgres 14+ running locally.

```bash
pnpm install
cp .env.example .env          # then fill it in — see the notes inside
```

`.env` is not in this repository and never will be: it holds the Backblaze B2 key
and the session secret. Generate the secret with `openssl rand -hex 32`; the B2
values come from your own bucket.

**Create the database and its two roles.** This is not optional ceremony. The
application connects as `myshop_app`, which is `NOSUPERUSER NOBYPASSRLS`, because a
superuser ignores every row-level-security policy — including a `FORCE`d one — and
silently turns tenant isolation off. That exact mistake is recorded in
`docs/HISTORY.md`.

```bash
createdb myshop
pnpm --filter @myshop/db migrate
```

**Prove tenants are actually isolated** before trusting it with anyone's data.
There are two audits and they prove different things:

```bash
pnpm --filter @myshop/db rls-audit
```

fails loudly if the connection is a superuser, if any tenant table has no policy,
or if one organisation can read another's rows. And, with the API running:

```bash
pnpm --filter @myshop/tools tenant-audit
```

signs up two real shop owners and has one try every route to reach the other. This
one is not optional: every shop's items, invoices, stock and khata live in object
storage, not Postgres, so RLS says nothing about them. See `docs/TENANCY.md`.

**Run it:**

```bash
pnpm --filter @myshop/api dev     # :5070
pnpm --filter @myshop/web dev     # :5175
pnpm --filter @myshop/site dev    # :5180 — the public landing page
```

Open http://localhost:5175 and choose **New shop**. Four fields and you have an
organisation, an owner and a first store.

The two top-level `client/` and `server/` directories are the frozen prototype,
kept for reference. They are npm-managed, not part of the pnpm workspace, and
nothing new should be built there.
