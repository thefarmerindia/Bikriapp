# ADR-011 — Tax-inclusive by default, switchable to exclusive

**Context.** Indian retail quotes MRP, which already contains GST, so tax is
extracted from the price. But the same shop billing a GST-registered buyer needs
tax-exclusive presentation with taxable value and tax shown separately. Both are
needed, often on the same day.

**Options.** (a) Inclusive only. (b) Exclusive only, converting for display.
(c) A single org-wide setting. (d) Inclusive default, overridable per invoice, item,
store or org, with the resolved mode snapshotted onto the invoice line.

**Choice.** (d).

**Why.** (a) and (b) each break half the customers. (c) fails the common case of one
shop serving both walk-in retail and small business buyers. Storing only a global
setting would also make historical invoices re-derive their tax from whatever the
setting says *today*, so a reprint could disagree with the paper the customer holds.
Snapshotting `price_inclusive` per line is the same discipline already applied to
`tax_rate_id`. In the inclusive case tax is derived by subtraction rather than
multiplication, which makes `taxable + tax == gross` exact and keeps the printed
total clean.

**Cost if wrong.** Four levels of override is more configuration surface than a
single flag, and a user who switches the default without understanding it can
misprice a catalogue — the same number means two different things. Mitigated by the
price field always stating its mode, and by the change never touching issued
invoices. If the per-item level proves unused it can be dropped without a data
migration, since `NULL` already means inherit.
