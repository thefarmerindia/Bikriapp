# Product specification

What each module does, what it deliberately does not do in v1, and how we know it
works. Architecture lives in `ARCHITECTURE.md`; this is the functional contract.

The reader to keep in mind: a shop owner with 1–5 outlets, a ₹10,000 Android tablet
at the counter, patchy 4G, and one or two staff they do not fully trust with margin
data.

---

## 0. Module map

| Module | v1 | Why |
|---|---|---|
| Billing / POS | **Yes** | The daily habit. Nothing else gets used if this is not fast |
| Inventory | **Yes** | Billing needs a catalogue; stock falls out of it |
| Khata (credit ledger) | **Yes** | The hook. Millions already keep credit on paper |
| Sale tracking & reports | **Yes** | Why an owner logs in when not billing |
| P&L | **Yes** | The differentiator, and the reason cost data must be permissioned |
| Expenses | **Yes** | P&L is meaningless without it |
| Multi-level access | **Yes** | Explicit requirement; also the adoption unlock |
| Multi-store | **Yes** | Where the revenue is |
| Catalog builder | v1.1 | Valuable, but not a daily habit. Ships once billing is trusted |
| WhatsApp sharing | v1.1 | Costs money per message; needs the billing loop working first |
| Purchase orders / suppliers | v2 | Real need, large surface |
| Loyalty, schemes, barcode label printing | v2 | — |
| E-invoicing (IRP), e-way bills | Deferred | Triggered by a tenant crossing ₹5 crore AATO |

---

## 1. Billing / POS

**The one screen that must be perfect.** Everything else can be merely good.

### Flow
Scan or search → line appears → repeat → take payment → print → next customer.
Target: a 10-item bill in under 30 seconds, entirely on the keyboard.

### Rules
- **Browse-and-tap and scan-and-type are both first-class.** The catalogue is on
  screen as a tappable grid with category filters, and the search field holds focus
  so a scan appends a line without any click. An earlier design was search-only on
  the reasoning that a scanner is a keyboard device — that optimised for the equipped
  shop and broke the unequipped one, and plenty of counters own no scanner.
- Product cards show the price **this customer** will be charged, striking through
  the shelf price when a wholesale rate applies. A card advertising one price while
  the bill charges another reads as the app changing its mind.
- Search matches SKU, barcode and fuzzy name, against the **local** replica. No
  network in this path (ADR-008).
- Quantity, price override and line discount are inline. Price override requires
  `price.override` and writes an `audit_log` row with the original price and reason.
- **Retail and wholesale prices per item.** The tier resolves automatically when the
  customer is marked wholesale or the quantity crosses the item's break point, so a
  cashier billing a known wholesale buyer needs no extra permission. Manually
  switching a walk-in to wholesale needs `price.wholesale`. Items with no wholesale
  rate fall through to retail rather than blocking the sale. Precedence in
  `DATA_MODEL.md` §Price tiers.
- **Selling below cost warns** if the user has `cost.view`, and is silent if they do
  not — never leak margin through a warning message. The comparison uses the resolved
  tier price, so a wholesale rate below cost is caught.
- Out-of-stock does not block the sale. It warns and records the negative
  (`ARCHITECTURE.md` §7): a real shop sells the last packet the system forgot about,
  and refusing loses the customer.
- Held bills: a customer wanders off, the cashier parks the cart and starts another.
  Multiple parked carts, restored by name or number.
- Payment modes: cash, UPI, card, credit (to khata), and split across them. Split
  must total exactly; the UI cannot submit otherwise.
- Cash tendered → change is computed and shown large.

### Tax
- Prices are **MRP-inclusive by default** — that is how Indian retail quotes. Tax is
  extracted from the price, not added to it.
- **The mode is switchable at four levels**, most specific winning: a single invoice,
  an item, a store, or the org default. A retail counter bills inclusive; the same
  shop bills a GST-registered buyer exclusive, with taxable value and tax shown
  separately. Full precedence and arithmetic in `DATA_MODEL.md` §Price mode.
- The mode used is **snapshotted onto the invoice and each line**, so a reprint years
  later shows what the customer was actually handed, even if the setting has changed
  since.
- **Discount is applied before tax is extracted.** Discounting an inclusive price
  lowers the tax with it; subtracting the discount after computing tax overstates the
  tax and the bill will not reconcile.
- The price entry field always states which mode it is in. The same number means two
  different things, and a mistaken switch is a catalogue-wide pricing error.
- CGST+SGST when the store's `state_code` matches the customer's, IGST otherwise.
- Computed per line, rounded once per line, then summed. Residual to `round_off`.

### Verified by
Golden-file receipt tests; property test that any cart totals identically on device
and server; Playwright test that bills 5 items with the network cut and reconciles
on reconnect.

### Not in v1
Weight-scale integration, table/KOT flows (that is restaurant, not retail), returns
against an invoice older than 90 days.

---

## 2. Inventory

### Entities
Item (SKU, barcode, HSN, unit, cost, retail price, optional wholesale price and
quantity break, min-stock), stock ledger, stock levels per store. **Variants and batches are v2** — a kirana does not need them, and
modelling them badly is worse than omitting them.

### Rules
- Stock is the sum of an append-only ledger, never a stored counter
  (`DATA_MODEL.md`). `stock_levels` is a rebuildable projection.
- Every movement carries a reason: `SALE`, `PURCHASE`, `ADJUSTMENT`, `DAMAGE`,
  `RETURN`, `OPENING`.
- Adjustments require `stock.adjust` and a note. Silent stock edits are how theft
  is hidden.
- Low-stock is `qty <= min_stock`, surfaced as a list, not a nagging alert.
- Bulk import from Excel/CSV with a **dry-run preview** — row count, new vs updated,
  and every rejected row with its reason, before anything is written. The prototype's
  ExcelJS work is the reference here.

### Multi-store
Each store holds its own levels. Transfers are two ledger entries (out of A, into B)
linked by a transfer id, so stock is never in limbo.

### Verified by
Property test: for any sequence of movements, `SUM(ledger.delta)` equals the
projection. Rebuild-from-ledger produces byte-identical levels.

---

## 3. Khata — credit ledger

The module most likely to be someone's reason to switch.

### Rules
- A party is a customer or supplier, identified by phone within the org.
- Entries are `DEBIT` (they owe more) or `CREDIT` (they paid). Amount is always
  positive; direction carries the sign.
- **Balance is never stored.** It is the signed sum of entries (`DATA_MODEL.md`).
  This is the single most common source of "your app says the wrong amount", which
  is precisely the complaint that sinks competitors (`RESEARCH/001`).
- A credit sale writes both an invoice and a khata `DEBIT`, in one transaction.
- Corrections are reversing entries carrying `reverses_id`. Nothing is edited.
- Statement view: running balance, filterable by date, exportable as PDF.
- Reminders: a WhatsApp/SMS nudge with the balance and a UPI link. **Opt-in per
  party, rate-limited, and never automatic** — dunning someone's neighbour by
  surprise is how a shop loses a customer.

### Privacy
These are people who never signed up with us. Personal fields are encrypted per
party; erasure destroys the key and the financial rows survive redacted
(`DATA_MODEL.md`, `SECURITY.md`). DPDP deadline: 13 May 2027.

### Verified by
Property test: balance from entries equals the projection under any interleaving,
including reversals.

---

## 4. Sale tracking and reports

| Report | Answers |
|---|---|
| Day book | What happened today, by hour and by payment mode |
| Sales register | Every invoice in a range, filterable, exportable |
| Item-wise sales | What sells, what does not, what is dead stock |
| Retail vs wholesale | Split of revenue and margin by price tier |
| GST summary | Output tax by rate slab, ready for GSTR-1 preparation |
| Cash reconciliation | Expected drawer vs counted, with the variance named |

Rules: every report takes an explicit date range in **IST**, defaulting to today.
Every report states which timestamp it uses — `event_time` (when the sale happened)
or `recorded_at` (when we learned of it). Confusing these produces reports that are
quietly wrong for offline devices, which is why the distinction is in the schema.

Reports are read-only and, from stage 1, served from a replica.

### Not in v1
GSTR-1 filing (preparation only — filing needs a GSP and is a separate product
decision), scheduled email reports.

---

## 5. P&L

```
Revenue            sum of invoice totals, excluding tax, less returns
Cost of goods sold sum of line cost_paise at time of sale
Gross profit       revenue − COGS
Expenses           by category
Net profit         gross profit − expenses
```

- COGS uses the **cost captured on the invoice line**, not today's cost price. This
  is the one thing the prototype got right and it is preserved.
- Tax is not revenue. It is collected on behalf of the government and excluded.
- Every figure drills down to the rows behind it. An owner who cannot see why a
  number is what it is will not trust the number.
- The whole module is behind `report.pnl.view`, and `cost.view` gates cost columns
  everywhere else.

### Not in v1
Accrual accounting, depreciation, balance sheet, inventory valuation methods beyond
moving average.

---

## 6. Expenses

Category, amount, payment mode, date, note, optional receipt photo. Recurring
expenses (rent, salary) as templates. Feeds P&L directly. Deliberately simple —
this is a shop, not a finance department.

---

## 7. Catalog builder (v1.1)

A public, shareable page per store: `myshop.app/s/{slug}`.

- Owner picks which items appear, with photo, name, price; stock optionally hidden.
- Statically rendered and cached — it must load fast on a customer's phone over 3G,
  and it must not put load on the billing path.
- Share as a WhatsApp link. Orders arrive as enquiries, not payments — payment
  collection is a separate decision with its own compliance surface.
- No login for the customer. Nothing personal is collected.

---

## 8. Multi-level access

Full matrix in `PERMISSIONS.md`. The product-level points:

- Owner invites staff by email; staff set their own password. No shared logins.
  Sign-in is email + password or a 6-digit email one-time code; account identity
  is the email address (2026-09-10).
- A staff member is scoped to specific stores, or to all stores in the org.
- Cashiers get a **PIN on an enrolled device**, not a password — shift changes at a
  counter happen many times a day and a full login is friction that gets bypassed.
- **`cost.view` and `report.pnl.view` are off by default for every non-owner role.**
  This is the adoption unlock, and no competitor markets it (`RESEARCH/001`).
- Revocation is immediate — permissions are read per request, never from a token
  (ADR-010). Revoking a device also kills its offline invoice series.

---

## 9. Multi-store

- One organisation, many stores. Users, items and tax config are org-level; stock,
  invoices and cash are store-level.
- A store switcher, plus a consolidated view for anyone with org-wide access.
- Each store has its own invoice series per device (ADR-005), so numbering never
  collides across outlets.

---

## 10. Onboarding

The first ten minutes decide whether they ever come back.

1. Phone + OTP. No email, no credit card.
2. Shop name, type, state. GSTIN optional — many small shops are unregistered, and
   demanding it loses them at step two. Editable later under Manage → Shop settings,
   which also sets the invoice series and validates it against Rule 46(b)'s 16
   characters.
3. Add items: bulk Excel import, or scan-and-add as they go. **Never make them enter
   500 items before the first bill.**
4. First bill within five minutes, on sample data if needed.
5. Staff and permissions come later, prompted once they have billed for a week.

---

## 11. What we deliberately will not build

Saying no is a design decision, so it is recorded:

- **Lending.** Khatabook and OkCredit both tried monetising merchant credit and it
  did not pay — small tickets, unreliable data (`RESEARCH/001`). We charge for
  software instead.
- **A payment gateway.** Heavy compliance, thin margin, well served already. We link
  to UPI and record what was paid.
- **Full accounting / Tally replacement.** Different buyer, different product.
  We export cleanly to an accountant instead.
- **Restaurant POS.** KOT, tables and modifiers are a different product wearing
  similar clothes.
