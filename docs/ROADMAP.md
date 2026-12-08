# Roadmap

Sequenced by dependency and by risk, not by how impressive a milestone sounds. Each
milestone has an exit test — if it does not pass, the milestone is not done.

No dates. A single operator's throughput is unknown until a few milestones are
behind us, and inventing dates now would only make the plan wrong in a specific way.

---

## M0 — Unblock

Verify the three regulatory facts that gate everything: GST slabs (A-002), Rule 46(b)
invoice numbering (A-003), and whether series gaps are acceptable (A-004, needs a
chartered accountant).

**Exit:** `ASSUMPTIONS.md` A-002 and A-003 carry a government URL and fetch date, or
are restated as still-open with the consequences named.

**Why first:** A-003 is load-bearing. If multiple invoice series are not permitted as
understood, ADR-004 and ADR-005 both need rework, and every line of invoice code
written before that would be wasted.

## M1 — The money engine

`packages/domain`: `Money` over `bigint` paise, explicit rounding, per-line tax with
`round_off` residual, invoice-number formatting and validation.

**Exit:** every property in `TESTING.md` passes, 100% branch coverage, and the same
package runs unchanged under Node and in a browser.

**Why here:** it needs no database, no Docker and no network, so it can be built and
proven today on the current machine. Everything else depends on it.

## M2 — The safe foundation

Workspace tooling, `packages/db` with the schema from `DATA_MODEL.md`, RLS policies,
`tools/rls-audit.ts`, `packages/contracts`, a Fastify skeleton that sets
`app.org_id` per transaction, and CI running all of it.

**Exit:** `make verify` is green, and the RLS audit proves every tenant table rejects
a cross-tenant read and write.

## M3 — One shop can bill

Org, store, membership, permissions. Items and stock ledger. Invoice series and block
allocation. The billing endpoint with **server-side total recomputation**. The POS
screen against a local replica.

**Exit:** a bill can be created on a device with the network disconnected and appears
correctly on the server after reconnecting, with no duplicate.

**This is the milestone that proves the thesis.** Everything before it is scaffolding
and everything after is breadth.

## M4 — A shop can rely on it

Khata with balance-as-a-sum. Sale reports, GST summary, P&L behind `report.pnl.view`.
Expenses. Thermal printing validated **on real hardware** (`RESEARCH/004` flags this
as untested and it is the most common cause of POS abandonment). Backup with a
**tested restore**.

**Exit:** run one real shop for two weeks. Not a pilot programme — one shop, watched
closely.

## M5 — Many shops

Onboarding without hand-holding. Subscription and plan enforcement. Multi-store.
Per-tenant rate limits. Error tracking and structured logs. DPDP consent, export and
crypto-shred erasure.

**Exit:** a shop owner signs up, imports their catalogue and issues a first bill
without contacting us.

## M6 — Reach

Catalog builder and public storefront. WhatsApp invoice sharing, metered per tenant
(`RESEARCH/004`: about ₹0.145 per utility message, with a pricing change due
1 October 2026). Barcode label printing. Purchase orders and suppliers.

---

## Triggers, not schedule

These are deliberately not milestones. Each revives when a measurement says so:

| Work | Trigger |
|---|---|
| E-invoicing / IRP | A tenant crosses ₹5 crore AATO |
| E-way bills | First wholesale customer |
| Read replica | Report p95 exceeds 500 ms |
| Table partitioning | Any table exceeds ~100M rows |
| Elasticsearch | A tenant exceeds ~50,000 items |
| Second region, Kubernetes, Kafka | A measurement nobody has taken yet |

## Risks that could reorder all of this

1. **A-003 turns out wrong.** Offline billing becomes illegal as designed; M3 needs a
   new numbering scheme. Mitigated by putting M0 first.
2. **Thermal printing fails on common Indian hardware.** WebUSB is documented as weak
   on error handling and graphics. Fallback is a native helper app, which is a real
   project. Validate during M4, not after.
3. **Offline sync proves harder than planned.** It is the differentiator and the
   hardest part. M1 and M2 exist to make it testable rather than hopeful.
4. **Nobody pays.** Khatabook and OkCredit both failed to monetise merchants through
   lending (`RESEARCH/001`). We charge for software from the start, which is why
   subscription lands in M5 rather than "later".
