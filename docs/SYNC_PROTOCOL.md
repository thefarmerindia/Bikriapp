# Sync protocol

The hardest part of the system and the one the competitors get wrong
(`RESEARCH/001`: the top complaints are data mismatch and data loss, not missing
features). `ARCHITECTURE.md` §7 summarises; this is the specification.

---

## 1. Model

The device holds a full replica of its stores' data in SQLite. It writes locally and
commits immediately. A background loop drains an **outbox** of commands to the server
and applies a **pull** stream back.

Commands, not row diffs. `invoice.create` carries intent; a row diff carries state,
and state cannot be validated or replayed. The server replays each command through
`packages/domain` — the same code the device ran — and can therefore reject anything
that does not reconcile.

```
device: write local ──▶ outbox ──▶ push ──▶ server replays ──▶ authoritative row
                                              │
        local ◀── apply ◀── pull ◀────────────┘
```

## 2. Identity and ordering

- Every command has a **ULID** generated on the device. This is the idempotency key.
- Every entity id is a **UUIDv7**, also device-generated. No round trip is needed to
  create anything.
- Each org has one monotonic `seq` (a Postgres sequence). Every synced row carries
  the `seq` at which it was written. The device's pull cursor is a `seq` high-water
  mark, which makes pull resumable and gap-free.
- `event_time` is set on the device from its clock and is **not trusted** for
  ordering. `recorded_at` is server time. Clock skew is expected; a tablet whose
  date is a year off must not corrupt the ledger.

## 3. Push

```http
POST /sync/push
Idempotency-Key: <batch ULID>
```
```jsonc
{
  "device_id": "01JB...",
  "cursor": 918273,            // what the device has already pulled
  "commands": [
    {
      "id": "01JBXK9...",      // ULID, the idempotency key
      "type": "invoice.create",
      "event_time": "2026-09-08T13:32:39+05:30",
      "payload": { "invoice_id": "018f...", "lines": [ /* ... */ ] },
      "client_total_paise": 141950   // checksum only — never stored as the total
    }
  ]
}
```

Server, per command, in its own transaction:

1. `INSERT ... ON CONFLICT DO NOTHING` into `sync_commands` keyed by the ULID.
   A conflict means this is a replay → return the original result, do nothing else.
2. Resolve the actor's permissions from `memberships`. Reject if the device or
   membership is revoked.
3. Replay the command through `packages/domain` against current prices and the
   tax rates **in force at `event_time`**.
4. Compare the computed total against `client_total_paise`. On mismatch: reject with
   `TOTAL_MISMATCH`, record both figures, and raise an alert — this means the device
   and server disagree about arithmetic, which is either a version skew or tampering.
5. Write the rows, assign `seq`, record the outcome in `sync_commands`.

```jsonc
{
  "results": [ { "id": "01JBXK9...", "status": "applied", "seq": 918301 } ],
  "cursor": 918301
}
```

`status` is `applied` | `duplicate` | `rejected`. A `rejected` command carries a
machine-readable `reason` and is **not retried** — it moves to a review queue the
owner can see. Silent retries of a rejected financial command are how duplicates get
created.

**Batch semantics:** commands are independent and each commits separately. A single
bad command does not block the batch. Ordering within a batch is preserved for
commands touching the same entity.

## 4. Pull

```http
GET /sync/pull?since=918301&limit=500
```

Returns changed rows for the device's stores in `seq` order, plus a `next_cursor` and
`has_more`. The device applies them in a single local transaction and advances its
cursor only on success — a crash mid-apply replays the same page harmlessly.

Rows the device must never receive are filtered server-side by permission, not hidden
client-side. A device whose user lacks `cost.view` **is not sent `cost_paise` at
all**. Client-side hiding of margin is not a control.

## 5. Conflicts

Decided per entity. There is no global rule, because money and item names deserve
different answers.

| Entity | Rule | Rationale |
|---|---|---|
| Invoice | Immutable once issued. No conflict possible | It was printed and handed over. It cannot change |
| Invoice cancellation | Idempotent; second cancel is a no-op | — |
| Stock ledger | Append-only. Concurrent deltas all apply | Sum is order-independent. Negative stock is flagged, not blocked |
| Khata entry | Append-only, same as stock | Balance is a sum, never a stored value |
| Item master | Field-level LWW on `updated_at`, `device_id` breaking ties; full version history kept | Not money. Someone must win, and the loser is recoverable |
| Settings, tax config | Server wins. Devices are read-only for these | Org-level config should not be edited from a counter |

**Negative stock is allowed by design.** A shop sells the last packet the system
forgot about. Blocking the sale loses a customer; recording it and surfacing an
exception keeps the books honest and the sale made.

## 6. Invoice numbers

Numbers come from a device's pre-allocated block (ADR-005), so an offline device
never asks the server for one. Blocks are requested at 20% remaining. Exhaustion
offline stops tax-invoice issuance rather than issuing a non-compliant number.

The server validates on sync that the number falls inside a block actually issued to
that device, and that the number is unused. A number outside its block is rejected —
this is the check that catches a cloned or tampered device.

## 7. Failure modes, and what happens

| Failure | Behaviour |
|---|---|
| No connectivity | Bill locally, outbox grows. A visible calm badge, never an error |
| Server 5xx | Exponential backoff with jitter, cap 5 min. Outbox is durable |
| Partial batch | Per-command results; applied ones are not resent |
| Duplicate push (retry after timeout) | ULID conflict → original result returned. **Cannot double-post** |
| Clock skew | `event_time` recorded as sent, flagged if it deviates from server time by more than an hour. Ordering uses `seq` |
| Device lost | Revoke it. Its block is closed; unused numbers recorded as cancelled |
| Outbox older than 90 days | `sync_commands` retention exceeded → device must full-resync |
| Schema version skew | Device sends its `domain` version; server rejects with `UPGRADE_REQUIRED` if it cannot replay that version faithfully |

The last one matters: if a device runs an old tax engine, its totals will legitimately
differ from the server's. Rejecting on version skew is correct; silently accepting the
device's number is not.

## 8. What this is not

Not a CRDT (ADR-004). CRDTs guarantee convergence, not correctness — two replicas can
merge into a state that is conflict-free and financially wrong, with nobody alerted.
Here, invoices are immutable, ledgers are append-only sums, and the only LWW is on
non-financial master data.

## 9. Verified by

- Property test: any interleaving of commands across N devices converges to the same
  final state, and the sum of the ledger equals the projection.
- Replay test: pushing the same batch 100 times produces exactly one invoice.
- Out-of-order test: pages applied with gaps and repeats converge.
- Partition test: two devices bill the same item offline past available stock; both
  sales survive, stock goes negative, one exception is raised.
- Playwright: bill offline, kill the network mid-sync, reconnect, assert no duplicate
  and no loss.
