# 003 — Hosting, latency and multi-tenancy patterns

**Fetched: 2026-09-08.** Secondary sources throughout; no vendor pricing page was
fetched directly. Cloud pricing changes frequently — treat every figure as indicative
and recheck before committing spend.

## Question

Where should this run to give Indian shops low latency at a cost one operator can
carry, and how should 100,000 tenants share a database?

## Multi-tenancy

The three patterns and where they break:

- **Schema-per-tenant** does not scale past roughly 100 tenants. With 10,000 clients
  and 50 tables you get 500,000 files in the database directory, plus a migration
  that must run 10,000 times. Good for a handful of large tenants; wrong for many
  small ones.
- **Shared tables with application-level `WHERE org_id = ?`** scales fine and is one
  forgotten clause away from a cross-customer leak.
- **Shared tables with Row-Level Security** scales to hundreds of thousands of
  tenants on a single cluster and costs roughly **1–5%**, because the planner treats
  policy predicates like `WHERE` clauses and can push them into index scans.

The framing that decided it: RLS is "the difference between *we will remember to
filter* and *we cannot forget to filter*."

**The documented limitation:** RLS isolates *rows*, not resources. Disk, CPU and
cache remain shared, so a heavy tenant can degrade others. That is a real gap, not a
footnote — mitigated by per-tenant rate limits, and solved properly only by
partitioning or a dedicated cluster.

Also found, and acted on: the policy must be `FORCE`d, or the table owner bypasses it
— which is exactly the case when the application connects as owner.

→ ADR-002.

## Hosting and latency

| Provider | India region | Note |
|---|---|---|
| DigitalOcean | **Bangalore** | Sub-100 ms from India. USD billing only, no KYC friction for Indian customers |
| AWS | **ap-south-1** (Mumbai) | Best peak performance; egress roughly an order of magnitude more expensive |
| Vultr / Linode | Mumbai | Comparable to DO |
| Hetzner | **None today** | ~180–220 ms from India. A Mumbai datacentre was reported as launching July 2026 — unverified, and time-sensitive |

Cost shape: Hetzner is roughly 60% cheaper than DigitalOcean for equivalent compute
(a CPX22, 2 vCPU/4 GB, at about €7.99/mo against a $24/mo Basic Droplet), and egress
differs enormously — 2 TB/month costs roughly $170 on AWS, $20 on DigitalOcean, and
nothing on Hetzner.

Summary from the sources: *AWS wins on peak performance; Hetzner wins on
price-adjusted performance; DigitalOcean is the compromise* — and for India
specifically, DigitalOcean's native region is the latency advantage.

**Decision and the reason it is easy:** offline-first removes the network from the
latency-critical path entirely. Only reports, admin and background sync are served
remotely. So we need *an* India region, not a global edge network, and the choice can
be made on cost and portability rather than on milliseconds. → ADR-006.

## What I could not find

- No vendor pricing page was fetched directly; all figures are secondary.
- No independent latency measurement from Indian ISPs to any of these regions.
- Nothing on Hetzner Mumbai beyond a reported announcement (A-009).
- No benchmark of RLS overhead at our table sizes — the 1–5% figure is a general
  claim, not a measurement of this schema.

## Sources

- https://www.thenile.dev/blog/multi-tenant-rls
- https://www.adiagr.com/blog/07-saas-postgres-multitenancy-patterns/
- https://queryplane.com/blog/postgres-row-level-security-in-practice/
- https://ricofritzsche.me/mastering-postgresql-row-level-security-rls-for-rock-solid-multi-tenancy/
- https://www.forasoft.com/blog/article/aws-vs-digitalocean-vs-hetzner-1302
- https://betterstack.com/community/guides/web-servers/digitalocean-vs-hetzner/
- https://aiccloud.in/blog/top-5-hetzner-alternative-india-2026

**Confidence: medium-high on the tenancy pattern** — consistent across independent
sources and consistent with how Postgres works. **Medium-low on cost figures**, which
are secondary and perishable.
