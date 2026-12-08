# API

> **STATUS: TARGET DESIGN, NOT THE RUNNING API.** Checked against the code on
> 2026-09-11 and it describes almost none of it. The live server is
> `node:http` in `apps/api/src/index.ts`, not Fastify; the base path is `/api`,
> not `/v1`; `packages/contracts` is an empty directory, so nothing generates an
> OpenAPI document; `X-Store-Id` and `Idempotency-Key` are not implemented; and
> money crosses the wire as strings, not JSON numbers, because it is `bigint`
> paise.
>
> It is kept because it is the shape the platform is being built toward — the
> same reason `client/` and `server/` are kept — but it must not be read as a
> description of what is deployed. **For the API as it actually is, see
> `docs/ARCHITECTURE.md`.** The 18 live endpoints are listed there.


Fastify, JSON over HTTPS. Every request and response is validated by a Zod schema in
`packages/contracts`, which also generates the OpenAPI document — so the client and
server cannot drift.

---

## Conventions

| | |
|---|---|
| Base | `/v1` |
| Auth | `Authorization: Bearer <opaque session token>` (ADR-010) |
| Tenant | Derived from the session. **Never from a header, query or body** |
| Store | `X-Store-Id` where a request is store-scoped; validated against membership |
| Idempotency | `Idempotency-Key` required on every POST that creates money |
| Money | Integer paise, as JSON numbers within safe-integer range; documented per field |
| Price mode | Every price field states whether it is tax-inclusive. Responses echo the resolved `price_inclusive` rather than leaving the client to infer it |
| Time | RFC 3339 with offset. Server returns UTC; clients render IST |
| Errors | RFC 9457 problem+json |

```jsonc
{ "type": "https://myshop.app/errors/total-mismatch",
  "title": "Computed total does not match the submitted total",
  "status": 422,
  "detail": "server computed 141950, client sent 141900",
  "instance": "/v1/sync/push",
  "code": "TOTAL_MISMATCH" }
```

`code` is the stable machine-readable value. `title` and `detail` are for humans and
may change.

## Rules

1. **The server recomputes every monetary amount.** A client total is a checksum
   compared against the server's own computation, never a value that is stored.
2. **Permissions are resolved per request** from `memberships`, never read from the
   token.
3. Every handler opens a transaction and issues `SET LOCAL app.org_id` before its
   first query. There is no code path that queries tenant data without it.
4. Rate limits are per org **and** per device, in Redis. A single tenant cannot
   exhaust shared capacity (the known limitation of shared-table tenancy, ADR-002).
5. List endpoints are cursor-paginated. No offset pagination anywhere — it drifts
   under concurrent writes and degrades on large tables.

---

## Surface

### Auth and session
```
POST   /v1/auth/otp/request        phone → OTP
POST   /v1/auth/otp/verify         → session token
POST   /v1/auth/password           phone + password → session token
POST   /v1/auth/pin                device PIN (enrolled devices only)
DELETE /v1/auth/session            log out (revokes server-side)
GET    /v1/me                      user, orgs, memberships, resolved permissions
```

### Devices
```
POST   /v1/devices/enrol           → device_id + initial number block
GET    /v1/devices
DELETE /v1/devices/:id             revoke; closes its invoice block
```

### Sync — the hot path
```
POST   /v1/sync/push               batch of commands      (SYNC_PROTOCOL.md §3)
GET    /v1/sync/pull?since=<seq>   changed rows by seq    (SYNC_PROTOCOL.md §4)
GET    /v1/sync/bootstrap          full replica for a new device
```

### Catalogue
```
GET    /v1/items              search, cursor-paginated
POST   /v1/items              item.manage
PATCH  /v1/items/:id          item.manage
POST   /v1/items/import       dry-run preview then commit
GET    /v1/items/:id/stock    per store
```
`cost_paise` is **omitted from the response entirely** without `cost.view`. Not
nulled, not zeroed — absent, so it cannot leak through a client bug.

### Billing
```
POST   /v1/invoices           create. Idempotency-Key required
GET    /v1/invoices           filter by date, store, user, party
GET    /v1/invoices/:id
POST   /v1/invoices/:id/cancel
GET    /v1/invoices/:id/pdf
```

### Stock, khata, expenses
```
POST   /v1/stock/adjust       reason required; audited
POST   /v1/stock/transfer     between stores

GET    /v1/parties            search by name or phone
POST   /v1/parties
GET    /v1/parties/:id/statement
POST   /v1/khata/entries      idempotent
POST   /v1/khata/remind       rate-limited, opt-in

GET/POST /v1/expenses
```

### Reports — read replica from stage 1
```
GET /v1/reports/daybook?date=
GET /v1/reports/sales?from=&to=&group_by=
GET /v1/reports/pnl?from=&to=          report.pnl.view
GET /v1/reports/gst?from=&to=          report.gst.view
GET /v1/reports/stock-valuation        cost.view
```

### Administration
```
GET/POST/PATCH /v1/stores
GET/POST/DELETE /v1/memberships        no privilege escalation (PERMISSIONS.md)
GET/PUT /v1/settings
GET/POST /v1/invoice-series
GET /v1/audit-log                      audit.view
POST /v1/export                        async; produces a signed download
```

### Public — no auth, separate rate limit, cached at the edge
```
GET /v1/public/catalog/:slug
```
Served from cache and isolated from the authenticated API, so catalogue traffic can
never affect billing.

---

## Versioning

`/v1` changes only additively. A breaking change means `/v2`, with both served during
a deprecation window. Devices send their `packages/domain` version on sync; a server
that cannot faithfully replay that version responds `UPGRADE_REQUIRED` rather than
computing a total the device would disagree with (`SYNC_PROTOCOL.md` §7).

## Not built yet

Nothing in this document exists. It is the contract to build against, and
`packages/contracts` is the source of truth once written — if the two disagree, the
schemas win and this file is wrong.
