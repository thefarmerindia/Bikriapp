# ADR-005 — Device-scoped invoice series with pre-allocated blocks

**Context.** GST Rule 46(b) requires serial numbers ≤16 characters, consecutive and
unique per financial year, but explicitly permits multiple series. Offline devices
cannot share one counter.

**Options.** (a) Central counter, block billing when offline. (b) Temporary numbers
renumbered on sync. (c) One series per device with pre-allocated sequence blocks.

**Choice.** (c). Format `{prefix≤3}{device≤2}/{FY4}/{seq5}` ≤ 16 chars, validated at
configuration time.

**Why.** (a) defeats the product's core promise. (b) is non-compliant — an invoice
handed to a customer cannot later change its number. (c) uses the multiple-series
allowance exactly as a physical multi-counter shop does.

**Cost if wrong.** A device lost mid-block leaves a gap in its series. Physical
invoice books share this property and the conventional remedy is recording unused
numbers as cancelled. **This needs a chartered accountant's sign-off before launch —
it is not settled by reading secondary sources.** See ASSUMPTIONS A-004.
