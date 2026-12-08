# ADR-006 — Single India region, boring infrastructure

**Context.** Low latency for Indian shops, on a budget, run by one operator.

**Options.** (a) AWS ap-south-1. (b) DigitalOcean Bangalore. (c) Hetzner (EU).
(d) Multi-region edge.

**Choice.** (b) to start, with the application kept provider-portable (plain Docker,
no managed-service lock-in). Revisit at stage 1.

**Why.** Hetzner is ~180–220 ms from India with no India region today (a Mumbai
launch was announced for July 2026 — unverified), which is disqualifying for the
admin/report path despite being much cheaper. AWS costs more and its egress is an
order of magnitude above the alternatives; its compliance features are not needed yet.
Multi-region is pointless because offline-first already removes the network from the
latency-critical path — the only thing served remotely is reports and sync.

**Cost if wrong.** A migration between providers. Kept cheap by avoiding managed
services beyond Postgres and Redis, both of which are portable.
