# Testing

"Robust and bug-free" is a claim that has to be earned. This is how.

The governing idea: **money bugs are not found by example-based tests**, because the
failing input is always the one nobody thought of. Property tests and database
constraints do the real work; unit tests document intent.

---

## The pyramid, weighted for this product

| Layer | Tool | Runs in | What it proves |
|---|---|---|---|
| Property | Vitest + fast-check | < 10 s | Money and ledger invariants hold for *generated* inputs |
| Unit | Vitest | < 10 s | Specific behaviours and regressions |
| Schema | Postgres constraints | always | Invariants that must hold even against `psql` |
| RLS audit | `tools/rls-audit.ts` | CI, every commit | No table leaks across tenants |
| Contract | Zod + OpenAPI diff | CI | Client and server cannot drift |
| Integration | Vitest + Testcontainers | < 3 min | Real Postgres, RLS on, real transactions |
| Sync | Integration | < 3 min | Replay, reorder, partition, partial batch |
| E2E | Playwright | < 8 min | The POS works, including offline |
| Golden file | Vitest snapshots | < 10 s | Receipts and PDFs do not silently change |
| Load | k6 | nightly | Stage-1 sizing holds |

## Properties that must hold

Written as executable properties, not prose:

```
∀ cart.  sum(line.total) − discount + tax + round_off = invoice.total
∀ cart.  domain.total(cart) on device === domain.total(cart) on server
∀ cart.  |round_off| ≤ 0.5 × number_of_lines   (rounding cannot accumulate)
∀ movements. sum(stock_ledger.delta) === stock_levels.qty
∀ entries.  signed_sum(khata_entries) === party.balance
∀ commands. applying any permutation of independent commands → same final state
∀ batch.    pushing it N times creates exactly one invoice
∀ amount.   parse(format(amount)) === amount        (no paise lost in display)
∀ line.     inclusive:  taxable + tax === gross     (exact, by construction)
∀ invoice.  cgst + sgst + igst === tax
∀ invoice.  |cgst − sgst| ≤ line_count   (per-line rounding skew, see HISTORY)
∀ line.     exclusive:  taxable + tax === total
∀ line,d.   tax(discount d applied) ≤ tax(no discount)   (discount precedes tax)
∀ item,qty. resolve_tier() is total — never returns NULL, falls back to retail
∀ line.     price_tier = 'OVERRIDE'  ⟺  unit_price ≠ list_price
∀ price,r.  exclusive(inclusive_to_exclusive(p, r), r) ≈ p   (± 1 paise, documented)
```

The second one is why `packages/domain` is a shared package rather than two
implementations (ADR-007). It is the single most valuable test in the suite.

## Database as a test

Some invariants belong in the schema, where no code path can bypass them:

- `CHECK (total_paise = taxable_paise + tax_paise + round_off_paise)` on `invoices` —
  the database refuses an invoice whose parts do not add up, in either price mode.
- `EXCLUDE USING gist` on `tax_rates` — overlapping rate periods are impossible to
  insert, so a date can never resolve to two rates.
- `CHECK (amount_paise > 0)` on `khata_entries` — direction carries the sign, so a
  negative amount is always a bug.
- `price_inclusive` is `NOT NULL` on `invoices` and `invoice_lines` — the mode must
  have been resolved and recorded, never left to be re-derived at read time.
- `UNIQUE (org_id, invoice_no)` — duplicate numbers cannot exist.

A test that a constraint exists is worth more than a test that code respects it.

## The RLS audit

`tools/rls-audit.ts` enumerates `information_schema`, and for every table with an
`org_id` column:

1. Asserts RLS is enabled **and** `FORCE`d.
2. Asserts a policy exists with both `USING` and `WITH CHECK`.
3. Seeds two orgs, sets `app.org_id` to the first, and asserts a read of the second's
   rows returns zero and a write is rejected.

A new table with no policy fails the build. This is the cheapest test in the repo and
it is the one that prevents the worst possible incident.

## Offline is tested, not assumed

```ts
await context.setOffline(true);
// bill five items, take payment, print
await context.setOffline(false);
// assert: one invoice on the server, no duplicate, correct total, stock reconciled
```

Plus: kill the network *mid-push*; push the same batch twice; two devices selling the
last unit of the same item simultaneously.

## What is deliberately not tested

- Third-party SDK internals (B2, WhatsApp) — mocked at our boundary, with contract
  tests against their documented shapes.
- Visual pixel-diffing — brittle. Accessibility (axe) and golden-file *print* output
  are checked instead.
- The frozen prototype in `client/` and `server/`. It is reference, not shipping code.

## CI gates

Every commit: typecheck → lint → property + unit → **RLS audit** → contract →
integration. Nightly: E2E, load, `pnpm audit`.

A red build is not merged. There is no "fix it in the next PR" for a money or
isolation failure.

## Coverage

Line coverage is not a target — it rewards testing getters. Instead:
`packages/domain` must have **100% branch coverage**, because every branch there is a
money decision. Elsewhere, coverage is reported and not gated.
