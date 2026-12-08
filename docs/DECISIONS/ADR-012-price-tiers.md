# ADR-012 — Two price tiers: retail and wholesale

**Context.** Shops routinely sell the same stock at a counter and to small businesses
at a lower rate. A single `price` column forces staff to type wholesale prices by
hand, which is slow, unauditable, and indistinguishable from an arbitrary discount.

**Options.** (a) One price, handle wholesale via manual override. (b) A
`wholesale_price` column. (c) General price lists with per-party negotiated rates.
(d) Two tiers on the item, plus a tier flag on the party and a quantity break.

**Choice.** (d). `price_tier` is stored as text, not a boolean.

**Why.** (a) loses the distinction between *applying a rate the owner set* and
*inventing one*, which matters for both auditing and permissions — those are
different acts and get different permissions here. (c) is the right end state but is
a large surface for a v1 nobody has asked for yet. (d) covers the common case, makes
the tier resolve automatically for known wholesale customers so a cashier needs no
extra permission, and snapshots `price_tier` and `list_price_paise` onto the line so
retail-versus-wholesale margin is reportable without re-derivation.

Storing the tier as text rather than `is_wholesale boolean` means a third tier costs
a new value, not a migration.

**Cost if wrong.** Two tiers may prove too few, and per-party negotiated pricing will
eventually be asked for. Migrating to full price lists later means backfilling
`price_tier` on historical lines — but the column already exists and holds a real
value, so the backfill is a mapping rather than a reconstruction. If quantity breaks
go unused, `wholesale_min_qty` is nullable and costs nothing.
