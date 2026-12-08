# Code map

What each file actually does, as of 2026-09-09. `HANDOFF.md` §2 says which parts
are real; this says where they are.

Line counts are indicative, not a target.

---

## `packages/domain` — the money and tax engine

**The most important package.** It runs unchanged on the device and (once it
exists) on the server, which is the mechanism that makes an offline total and the
server's recomputation of it provably identical (ADR-007). 63 tests, 100% branch
coverage. Pure TypeScript — no DOM, no Node, no I/O.

| File | Responsibility |
|---|---|
| `money.ts` (152) | `Paise`/`Milliunits`/`BasisPoints` branded types, `divRoundHalfUp` (**the only place rounding happens**), `splitHalf` for CGST/SGST, `format`/`parse` with Indian lakh grouping built by string manipulation so large amounts cannot lose precision |
| `tax.ts` (75) | `computeTax` for both price modes. Inclusive derives tax by **subtraction**, making `taxable + tax === gross` exact by construction |
| `pricing.ts` (65) | `resolvePrice` — override → manual wholesale → party tier → quantity break → retail. A missing wholesale rate falls through to retail rather than blocking a sale |
| `line.ts` (72) | `computeLine` — resolves price, applies discount **before** tax, returns the split plus `unitPrice`, `tier`, `listPrice` snapshots |
| `invoice.ts` (52) | `computeInvoice` — sums rounded lines. `total = taxable + tax + roundOff`, the invariant the database also enforces |
| `invoiceNumber.ts` (86) | Rule 46(b) formatting and validation: ≤16 chars, per-device series, financial year (April–March). **Gated on assumption A-003** |

Tests in `packages/domain/test/`. The property tests are the ones that matter —
money bugs are not found by example-based tests.

---

## `apps/web` — the new app (runs at :5175)

React 18 + Vite + TypeScript. **No server, no auth, no sync.** State lives in
`localStorage`, which is a stub for the SQLite/OPFS replica the architecture calls for.

### State

| File | Responsibility |
|---|---|
| `state/store.ts` (483) | The whole data model and all pure operations: `StoredItem`/`PricedItem`, `StaffMember` + `ROLE_PRESETS` + `Permission`, `ShopSettings`, invoices, parties, khata, stock moves. `commitSale` writes an invoice, its stock movements and any credit in one step. `stockOf`/`balanceOf` are **sums over ledgers, never stored counters**. Persistence key is `myshop.v3` — bump the version when the shape changes so fields are never half-populated |
| `state/useApp.ts` (155) | The React binding. Exposes cart operations, `commitScan` (**resolves raw input synchronously** — a scanner sends Enter before React re-renders), `can(permission)`, and CRUD wrappers. `App` type is what every screen receives |

### Screens

| File | Responsibility |
|---|---|
| `App.tsx` (127) | Shell, tab routing, keyboard shortcuts (F4 payment, Esc clear). Tabs the signed-in person lacks permission for are **not rendered** |
| `screens/Manage.tsx` (623) | The admin area: item entry (GST slab as buttons, not free text), staff with role presets + per-permission grants, shop settings with live receipt preview and Rule 46(b) series validation |
| `screens/Inventory.tsx` (198) | Stock list. **Margin is computed against the taxable value**, not the shelf price — see `HISTORY.md` for the bug that caused |
| `screens/Khata.tsx` (234) | Party list, running-balance statement, record a payment |
| `screens/Reports.tsx` (162) | P&L from invoices and expenses, 14-day takings chart. Revenue excludes tax |

### Components

| File | Responsibility |
|---|---|
| `components/ProductGrid.tsx` (205) | Search + category chips + tappable cards. **Both scan and tap are first-class** — an earlier search-only design broke shops without a scanner. Cards show the price *this customer* pays |
| `components/BillPanel.tsx` (147) | The bill lines, deliberately narrow. Qty steppers are 32px for finger use |
| `components/TotalsPanel.tsx` (148) | Price mode toggle, tax breakdown, the 52px AMOUNT DUE panel, pay button |
| `components/CustomerPanel.tsx` (304) | Pick or create a customer without leaving the bill: name, phone, retail/wholesale, address, note. **Phone is the identity** — an existing number selects rather than duplicates |
| `components/PaymentSheet.tsx` (277) | Split tender across cash/UPI/card/credit. Refuses to settle unless parts add up; refuses credit without a customer |
| `components/TopBar.tsx` (87) | The one glass surface. Shop name, tabs, sync badge, current staff |
| `components/Icons.tsx` (61) | Inline stroke SVGs on a 24px grid. Never emoji |
| `data/catalogue.ts` (45) | 12 seed items. Real GST slabs; costs set so every price is profitable after tax |
| `lib/format.ts` (12) | `money`/`amount`/`splitAmount` — the only place currency becomes a string |
| `styles/tokens.css` | Colour, radius scale (concentric rule), height ladder, elevation, motion, the `:focus-visible` ring, and `.glass` |

---

## `packages/db` — schema and the tenant boundary (**never executed**)

| File | Responsibility |
|---|---|
| `src/schema/*.ts` | Drizzle tables: `tenancy`, `catalog`, `stock`, `billing`, `khata`, `ops`. Money is `bigint`; e-invoicing fields exist from day one so they are never a backfill |
| `src/rls.ts` (56) | `TENANT_TABLES` — the single source of truth for which tables are tenant-owned — and `policySql`. Policies are `FORCE`d, without which the table owner bypasses them |
| `src/client.ts` (40) | `withOrg()` — **the only place `app.org_id` is ever set**, from the session, via `set_config(..., true)` so it dies with the transaction |
| `src/migrate.ts` (51) | Applies `.sql` files in order, then **re-applies RLS every run** from `TENANT_TABLES`, so a new tenant table cannot ship without a policy |
| `migrations/` | `0000_extensions.sql`, `0000_schema.sql` (generated), `0001_constraints.sql` (CHECKs the ORM cannot express, plus the `EXCLUDE` that makes overlapping tax-rate periods impossible) |

## `tools/rls-audit.ts` (149) — **never executed**

Three passes: coverage (every `org_id` table is declared), structure (RLS enabled,
`FORCE`d, both `USING` and `WITH CHECK`), behaviour (a session scoped to one org
cannot read, insert, update or delete another's rows; an unscoped session sees
nothing). Exits non-zero on any failure. **Expect it to find bugs on first run.**

---

## `client/` + `server/` — the frozen prototype

Express + better-sqlite3 + JWT + Backblaze B2 + ExcelJS; React 18 + Vite + Tailwind.
~30 source files. **Do not add features here** (ADR-001).

Security fixes *were* applied (they were defects in running code, not features):
server-side total recomputation, ambiguous-PIN rejection, login throttling, and the
JWT secret. Known remaining defects are listed in `docs/STUBS.md` and left
deliberately.

---

## Empty by design — specified, not built

`apps/api`, `apps/worker`, `apps/site`, `packages/contracts`, `packages/sync`,
`packages/ui`, `packages/config`. See `HANDOFF.md` §2.
