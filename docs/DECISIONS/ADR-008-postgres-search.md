# ADR-008 — Postgres for search; no Elasticsearch

**Context.** Cashiers search products by partial name constantly, and it must feel
instant.

**Options.** (a) Elasticsearch/OpenSearch. (b) Postgres full-text + `pg_trgm`.
(c) Client-side search over the local replica.

**Choice.** (c) for the POS hot path, (b) for server-side admin search.

**Why.** The device already holds the tenant's full catalogue for offline billing, so
product search is a local query over a few thousand rows — faster than any network
call and free. Server-side, `pg_trgm` GIN indexes handle fuzzy matching well past
stage 1. Elasticsearch adds a stateful service, its own failure modes and real cost,
to solve a problem we do not yet have.

**Cost if wrong.** If catalogues grow past what a device should hold, the local
replica needs partial sync. Revisit when a tenant exceeds ~50,000 items.
