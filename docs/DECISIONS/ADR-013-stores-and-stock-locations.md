# ADR-013 — Separate "store" from "stock location"

**Context.** A shop owner with more than one outlet needs both arrangements, and
they are genuinely different businesses:

- **Same inventory** — two billing counters in one shop, drawing from one backroom.
  Sell the last packet at counter 1 and counter 2 must see it gone *immediately*.
- **Different inventory** — two outlets across town. Stock at MG Road has nothing
  to do with stock at Kothrud, and each reorders on its own.

The current schema hardwires them together: `stock_ledger.store_id` and
`stock_levels` keyed by `(org_id, store_id, item_id)` mean **one store is exactly
one inventory**. It can express the second arrangement and cannot express the first.

**Options.**
(a) Keep store = inventory, and model shared stock as "counters are devices, not
stores".
(b) A `shares_inventory_with` pointer on `stores`.
(c) A mode flag per organisation: `SHARED` or `PER_STORE`.
(d) Introduce `stock_locations`; a store points at one. Two stores may point at the
same location.

**Choice.** (d).

**Why.** The two arrangements are not two modes of one thing — they are the same
mechanism with a different mapping, and (d) says exactly that with no flag to branch
on. A device already belongs to a store (it needs its own invoice series, ADR-005),
so (a) would collapse a real distinction: two counters need separate numbering but
one stock pool. (b) makes the graph self-referential and raises "what if A shares
with B and B with C". (c) is the worst of both: an org-wide switch cannot express a
chain where two counters in the flagship share a pool while the other branches do
not, and changing the flag later has to rewrite history.

Under (d) each arrangement is just a mapping:

| Arrangement | Mapping |
|---|---|
| Two counters, one backroom | 2 stores → 1 location |
| Two outlets | 2 stores → 2 locations |
| Outlets plus a central godown | 3 stores → 3 locations, transfers between them |

Stock is physical. It sits *somewhere*, and that somewhere is not the same thing as
the till it is billed at. The indirection is the honest model, and it is what every
ERP eventually arrives at.

**Cost if wrong.** One more table and one more join on the stock path, plus a
concept a single-shop owner never needs to see — onboarding creates a store and its
location together and never mentions the word "location" unless a second store
appears. Migration cost is real but paid once, and it is far cheaper now, with no
production data, than after a chain has a year of ledger. If (d) proves unnecessary,
collapsing it back is mechanical; adding it later means rewriting the stock ledger's
grain, which is not.
