# ADR-002 — Shared tables with Postgres RLS

**Context.** 100,000+ tenants need isolation that survives application bugs.

**Options.** (a) Database-per-tenant. (b) Schema-per-tenant. (c) Shared tables with
`org_id` + RLS. (d) Shared tables, application-level `WHERE` only.

**Choice.** (c), with `FORCE ROW LEVEL SECURITY`.

**Why.** Schema-per-tenant collapses past a few hundred tenants — thousands of tables,
migrations across every schema, file-handle pressure. Shared+RLS scales to hundreds of
thousands on one cluster at roughly 1–5% overhead, because the planner treats policy
predicates like `WHERE` clauses and pushes them into index scans. Option (d) is one
forgotten clause away from a cross-customer leak; RLS is the difference between "we
will remember to filter" and "we cannot forget to filter".

**Cost if wrong.** A noisy tenant degrades shared CPU and cache — RLS isolates rows,
not resources. Mitigated by per-tenant rate limits and, at stage 2, `org_id` hash
partitioning. A very large tenant can be moved to a dedicated cluster later.
