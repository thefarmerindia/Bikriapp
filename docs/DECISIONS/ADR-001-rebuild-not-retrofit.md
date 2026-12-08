# ADR-001 — Rebuild the platform; keep the prototype as reference

**Context.** `client/` + `server/` is a working ~7,000-line single-store POS
(Express + SQLite). The goal is multi-tenant SaaS at 100k+ tenants. The prototype has
no tenancy, stores money as floats, and uses SQLite server-side.

**Options.** (a) Retrofit in place. (b) Rebuild, keep the prototype as spec.
(c) Harden and ship single-store first.

**Choice.** (b).

**Why.** Tenancy, integer money and offline-first each touch every table and every
query — a retrofit is not smaller than a rebuild, and its half-migrated states are
where money bugs hide. The database holds only demo data (2 test orders), so there is
no migration burden to justify continuity. The prototype's real value is its encoded
domain knowledge — thermal receipts, Excel ledgers, PIN login, expense tracking —
which is preserved by reading it, not by extending it.

**Cost if wrong.** We rewrite working UI that could have been ported. Mitigated by
keeping the prototype runnable and lifting its components as references.
