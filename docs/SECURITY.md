# Security and privacy

What we are protecting, from whom, and how. Written now because retrofitting
encryption and isolation across 100,000 tenants is a project, not a patch.

---

## 1. What is worth stealing

| Asset | Why it matters |
|---|---|
| Another tenant's sales and margin data | A competitor down the street. This is the worst-case breach |
| Shop customers' phone numbers and debts | People who never signed up with us. DPDP-regulated |
| Purchase prices and margins | Staff seeing them costs the shop money and us the account |
| Session tokens and device enrolments | Issue invoices as someone else |
| Backups and exports | The whole database in one file |

## 2. Threat model

| Threat | Control |
|---|---|
| **Cross-tenant read via an app bug** | Postgres RLS with `FORCE` (ADR-002). App filters are an optimisation; RLS is the boundary. `tools/rls-audit.ts` proves it per table in CI |
| **Tenant id supplied by the client** | `app.org_id` is set only from the session. No endpoint accepts an org id as input |
| **Connection-pool leakage between tenants** | `SET LOCAL` inside a transaction, PgBouncer in transaction mode. A test asserts a pooled connection cannot carry a setting across transactions |
| **Cashier tampering with totals** | Server recomputes every amount; `TOTAL_MISMATCH` is rejected and alerted (`SYNC_PROTOCOL.md` §3) |
| **Replayed sync batch creating duplicate invoices** | ULID idempotency keys; replay returns the original result |
| **Cloned or stolen device** | Invoice numbers validated against the block issued to that device; enrolment revocable; offline authority capped at 24 h (`PERMISSIONS.md` rule 6) |
| **Fired staff retaining access** | Opaque sessions revoked server-side; permissions read per request, never from a token (ADR-010) |
| **Privilege escalation** | Nobody can grant a permission they do not hold; enforced server-side |
| **Margin leaking to a cashier** | `cost_paise` omitted from API responses without `cost.view` — absent, not nulled |
| **Credential stuffing** | argon2id, per-phone and per-IP rate limits, OTP throttling |
| **One tenant reading another's images** | Object keys are `orgs/<orgId>/…` and the prefix is taken from the SESSION, never the request. A read outside the caller's own prefix returns **404, not 403** — confirming an object exists is itself a disclosure. Verified: owner B gets 404 on owner A's key and an empty listing |
| **App connecting as a superuser** | The API refuses to start if `current_user` is a superuser: RLS would be silently inert. See `HISTORY.md` |
| **Secrets in the repo** | `.gitignore` verified; `.env.example` only. Missing secrets crash at startup, never default |
| **Noisy tenant starving others** | Per-org and per-device rate limits. RLS isolates rows, not CPU — this is the acknowledged gap in ADR-002 |

## 3. Inherited lessons

The prototype demonstrated three of these concretely, which is why they are rules
and not aspirations (`docs/STUBS.md`):

- `req.body.grand_total` stored without recomputation — post ₹1 for a ₹10,000 cart.
- `JWT_SECRET || 'retail_master_secret_key_2026_offline_pos'` — a missing env var
  silently enabled forged admin tokens.
- B2 credentials in plaintext in a database table.

## 4. Cryptography

| Use | Choice |
|---|---|
| Passwords | scrypt (node:crypto, RFC 7914), parameters stored in the hash so they can be raised without a migration. **Deviation from ADR-010's argon2id**: that needs a native build on every machine; revisit if a threat model demands it |
| Session tokens | 256 bits from the CSPRNG, stored **only as sha256**. A leaked dump must not be a pile of working sessions |
| Sessions | 256-bit random opaque tokens in Redis; short TTL; revocable |
| PII at rest | AES-256-GCM, per-party data key, keys wrapped by an org key |
| Phone lookup | HMAC-SHA256 blind index, keyed per org |
| Transport | TLS 1.3 only, HSTS |
| Backups | Encrypted at rest, keys held separately from the data |

**No hand-rolled cryptography.** Vetted libraries only.

## 5. DPDP Act 2023 / Rules 2025

Hard compliance deadline **13 May 2027** (`RESEARCH/002`, assumption A-006).

**Our position:** Data Fiduciary for the shop owner's own account data; Data
Processor for the shop's customer data, where the shop is the Fiduciary. That
distinction has to appear in the terms of service and in who may export or erase what
— a shop owner can erase their customer's data; we act on their instruction.

| Obligation | Implementation |
|---|---|
| Consent and notice | Plain-language notice at signup, stating purpose. Separate, not buried in terms |
| Purpose limitation | We do not collect a customer's address for a ₹200 credit entry |
| Data minimisation | Khata stores name and phone. No DOB — which also avoids the children's-data verification requirement entirely |
| Storage limitation | Retention policy per data class; financial records kept for the statutory period |
| **Erasure** | **Crypto-shredding.** Destroy the party's data key. Financial rows survive for tax retention with the identity unrecoverable |
| Access and correction | Self-serve export; corrections as reversing entries, never edits |
| Breach notification | Documented in `RUNBOOKS/`. Plain-language notice to affected individuals |
| Security safeguards | This document |

Erasure versus an append-only ledger is the real tension, and crypto-shredding is the
resolution: the row remains and balances still reconcile, but the person behind it
cannot be identified.

## 6. Operational

- Least privilege for database roles; the app role is not the owner, and RLS is
  `FORCE`d so even the owner is subject to policy.
- Audit log is append-only and covers permission changes, price overrides, stock
  adjustments, cancellations, exports, and P&L reads.
- Dependencies pinned; `pnpm audit` in CI; Dependabot.
- **Backups are not backups until a restore has been tested.** A restore drill is a
  scheduled task, not an assumption (`TASKS.md` #29).
- Incident response, breach notification and key rotation runbooks live in
  `docs/RUNBOOKS/`.

## 7. Known gaps

Recorded rather than glossed:

1. **Offline permission caching** — a revoked cashier keeps cached access on a
   disconnected device for up to 24 hours (`PERMISSIONS.md` rule 6). Deliberate; the
   alternative defeats offline billing.
2. **RLS isolates rows, not resources.** A heavy tenant can degrade shared CPU and
   cache. Mitigated by rate limits; solved properly only by partitioning or a
   dedicated cluster.
3. **No penetration test yet.** Required before public launch.
4. **DPDP position is unreviewed by a lawyer.** A-006 is a secondary-source reading.
5. **The device is trusted to hold a full replica**, including cost data when the
   user has `cost.view`. A rooted device can read it. Accepted: it is the same data
   the user may see on screen.
6. **No server-side monetary validation exists.** The API stores the shop document
   verbatim with only a type check. The domain engine validates money correctly
   client-side, but no endpoint re-computes totals (audit C-3, `AUDIT-2026-09-10.md`).
7. **Bearer token in `localStorage` + no CSP + no `nosniff`** — stored XSS in the
   app origin equals account takeover (audit H-1). The move to httpOnly cookies is
   planned but not done.
8. **No per-IP rate limiting**, only per-account login throttling. Credential
   stuffing across many accounts is unthrottled (audit M-1).
9. **The audit log table is never written to.** It exists and is RLS-scoped, but no
   API code records login, session, or role events (audit M-9).
10. **No production deployment infrastructure**: no Dockerfile, no SIGTERM handler,
   no reverse-proxy config, no backup system, no structured logging (audit §CRITICAL
   and §HIGH). This is the operations gap, tracked in `TASKS.md` §P0.6.

## 8. Audit trail of this document

- **2026-09-10** — Full codebase security and deployment audit.
  Findings: `docs/AUDIT-2026-09-10.md`. Derived tasks: `TASKS.md` §P0.6.
  HISTORY entry: "The first full audit".
