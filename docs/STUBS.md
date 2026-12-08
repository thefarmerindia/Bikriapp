# Stubs

What is fake, mocked or hardcoded right now. Recorded at the moment of creation.

| What | Where | Why | Replace when |
|---|---|---|---|
| ~~`tools/rls-audit.ts` has never been executed~~ | `tools/rls-audit.ts` | **RESOLVED 2026-09-09.** Postgres 17 installed, migrations applied, audit run. It failed on first execution and found two real bugs (superuser bypass, and an unscoped query crashing). Both fixed; **the audit now passes.** See `HISTORY.md` | — |
| Local state is `localStorage`, not SQLite/OPFS | `apps/web/src/state/store.ts` | Proves the shape — write locally first, survive a reload, never block on a network — but it will not hold a real catalogue and has no sync engine behind it | M3, when the sync engine lands |
| Demo catalogue is fictional | `apps/web/src/data/catalogue.ts` | 12 invented items. Rates are the real current slabs; costs are set so every price is profitable after GST | Replaced by real tenant data |
| `uuidv7()` returns a UUIDv4 | `packages/db/migrations/0000_extensions.sql` | Postgres 17 has no native `uuidv7()`; a hand-rolled one is easy to get subtly wrong. Ids are generated in the application instead | Move to Postgres 18, or vendor a tested implementation |
| Product/logo images are served by a single-user, unauthenticated desktop server | `apps/api/src/index.ts` | Holds the B2 key server-side and mirrors to B2 (source of truth). It is a direct replacement for the A-012 embedded-key design — **the browser no longer carries the B2 key**. Unauthenticated by design (desktop, localhost); that must not survive into the platform API | The platform API lands (task 11): sessions, RLS, `SET LOCAL app.org_id` |
| Image blobs are cached in IndexedDB keyed by object key | `apps/web/src/lib/b2.ts` | B2 is the source of truth; the cache just avoids re-downloading on every render and survives offline. A fresh session re-fetches from the API (which reads B2) if the cache is gone | The sync engine's media layer arrives in M3 |
| Bill download is an `.html` document, not PDF | `apps/web/src/lib/bill.ts` | The same generated document drives view, print and download, so they cannot drift; the view offers print-to-PDF. A genuine PDF would need a rendering dependency | A measured need for a true PDF generation path |
| Monthly export is `.csv`, not `.xlsx` | `apps/web/src/screens/Sales.tsx` | Opens directly in Excel (and LibreOffice/Sheets) with zero dependencies; SheetJS would add ~450 KB for the same data | The operator asks for a real `.xlsx` |
| ~~Plan prices are `null` placeholders~~ **RESOLVED 2026-09-11.** Prices are set, subscriptions have a clock, and `POST /api/plan` can no longer grant a paid tier. Payment collection is manual confirmation (`pnpm --filter @myshop/api sub pay`) until a provider is chosen — that is a deliberate stage, not a stub. | `packages/domain/src/plans.ts`, `apps/api/src/index.ts` | The five tiers exist (100/500/1000/5000/unlimited bills/day) and the server enforces the daily allowance — but no plan costs money yet. `POST /api/plan` records a tier change, never a payment. Pricing awaits the A-010 WhatsApp-rate recheck (TASKS 5c) and a payment provider | The first real price is set AND a payment method is chosen |
| OTP codes are returned in the API response | `apps/api/src/email.ts`, `apps/api/src/index.ts` | `AUTH_OTP_CHANNEL=dev` (the default) prints the one-time code to the server console and returns it as `devCode`. Fine for a local machine, **catastrophic in production** — the env must be a secret-flagged `smtp` value before any real tenant signs in | `smtp` channel is configured and a live-message test passes |
| Email delivery is `console.log`, not a real mailbox | `apps/api/src/email.ts` | The `smtp` channel is written (nodemailer) but has never delivered to a live mailbox; there is no secrets.json entry and no ".env.development" test | A test send through the operator's own mailbox |

## Inherited from the prototype (`client/`, `server/`)

The prototype is frozen reference, not shipping code, but its shortcuts are listed
so they are never mistaken for design decisions:

| What | Where | Note |
|---|---|---|
| Default credentials `admin/admin123`, `cashier/cashier123`, PINs `1234`/`0000` | `server/src/db/database.js` | Seeded on first run. Dangerous if ever exposed |
| PINs stored and displayed in plaintext | `server/src/db/database.js`, `client/.../UserManager.jsx` | **NOT fixed.** Ambiguous PINs are now refused and login is throttled, but PINs are still unhashed and visible to admins. Hashing them is a schema change; the rebuild does it properly |
| `requireRole` reads the role from a 30-day JWT | `server/src/middleware/authMiddleware.js` | **NOT fixed.** Demoting or firing someone leaves their old role valid for up to 30 days. ADR-010 fixes this with opaque revocable sessions |
| Invoice number generated outside the transaction | `server/src/routes/orders.js` | **NOT fixed.** Races under concurrent checkout, and resets daily rather than per financial year |
| ~~Hardcoded JWT secret fallback~~ | `server/src/middleware/authMiddleware.js` | **FIXED 2026-09-09.** Startup now crashes on a missing/short secret. Removing the fallback exposed that `server/.env` was never loaded and its `JWT_SECRET` was the same published constant — both fixed, secret rotated |
| B2 credentials stored plaintext in `store_settings` | `server/src/db/database.js` | Secrets in the database |
| ~~Client-supplied `grand_total` stored unverified~~ | `server/src/routes/orders.js` | **FIXED 2026-09-09.** The server recomputes every amount from validated line items and rejects a mismatch over 5 paise. Verified: ₹1 for a ₹440 cart is refused |
| Invoice number generated outside the transaction | `server/src/routes/orders.js:57` | Races under concurrent checkout |
| GST slabs in schema comment are pre-GST-2.0 (0/5/12/18/28) | `server/src/db/database.js` | Superseded 22 Sep 2025 |
| 8 seeded sample products, fictional store identity | `server/src/db/database.js` | Demo data |
