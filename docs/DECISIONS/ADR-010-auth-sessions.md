# ADR-010 — Phone-first login, opaque server-side sessions

**Context.** The prototype signs 30-day JWTs carrying `role`, with a hardcoded secret
fallback. Revoking a cashier does nothing for a month.

**Options.** (a) Long-lived JWTs. (b) Short JWT + refresh. (c) Opaque tokens in Redis
with server-side revocation.

**Choice.** (c). Phone + password (argon2id) or OTP; staff use a store PIN on an
already-enrolled device. Missing `SESSION_SECRET` crashes at startup — never a default.

**Why.** Permissions must be revocable immediately; a fired cashier is a real and
frequent event in retail. Opaque tokens make revocation a single Redis delete.
Permissions are resolved per request from `memberships`, never carried in the token.
Devices are separately enrolled and can be revoked individually, which also disables
their offline invoice series.

**Cost if wrong.** A Redis lookup per request (sub-millisecond, in-region) and Redis
becomes availability-critical. Accepted: it is already required for queues and rate
limiting, and sessions can fall back to a short-TTL signed token during an outage.
