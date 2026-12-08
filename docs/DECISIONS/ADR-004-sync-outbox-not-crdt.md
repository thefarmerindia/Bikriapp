# ADR-004 — Outbox + idempotent replay, not CRDTs

**Context.** Devices bill offline and must converge without losing or duplicating money.

**Options.** (a) CRDT-merged replicas. (b) Last-writer-wins on rows. (c) Append-only
outbox of commands with server-side replay and idempotency keys.

**Choice.** (c), with per-entity conflict rules.

**Why.** CRDTs guarantee convergence, not *correctness*: two replicas can merge into a
state that is conflict-free and financially wrong, and no one is alerted. Invoices are
immutable once issued, so the hardest conflict class simply does not arise. Stock is an
append-only ledger where concurrent deductions both apply. Only item master data needs
LWW, and it is not money. Client-generated ULIDs make retries free — a replayed command
returns its original result instead of writing a second invoice.

**Cost if wrong.** Command replay needs the server to hold `sync_commands` for a
retention window; a device offline longer than that must full-resync. Retention is
90 days, which is far beyond any realistic outage.
