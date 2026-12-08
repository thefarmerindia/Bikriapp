# 006 — GST across multiple stores

**Fetched: 2026-09-09.** Secondary sources (Tally, ClearTax, TaxGuru, CA blogs),
consistent with each other. No CBIC page was read — its TLS still fails. Treat the
shape as reliable and the detail as needing confirmation before filing anything.

## Question

An owner runs several outlets. Which of them need their own GST registration, and
what happens to tax when stock moves between them? This decides whether a branch
transfer is a bookkeeping entry or a taxable sale.

## Finding 1 — several branches in one state need only ONE registration

Multiple branches in the same state can be declared as **additional places of
business** under a single GSTIN. A separate registration per branch is **not
required**.

It is *optional*: a business may take separate GSTINs per branch in the same state
if it wants to. One condition found — the composition scheme must be applied
uniformly, either every branch or none.

## Finding 2 — a different state means a different registration

GST is state-wise. An outlet in another state is a separate registration with its
own GSTIN.

## Finding 3 — the transfer rule follows the GSTIN, not the distance

This is the part that matters, and it is not what one would guess:

| Movement | Is it a supply? | Document | Tax |
|---|---|---|---|
| Between branches on the **same GSTIN** | **No** | **Delivery challan** | **None** |
| Between **different GSTINs** (same state or different) | **Yes — deemed supply between "distinct persons"** | **Tax invoice** | GST charged; IGST when interstate |

An **e-way bill is required above ₹50,000** consignment value in *both* cases,
including the untaxed same-GSTIN one.

For a cross-GSTIN transfer the taxable value is the **open market value**, or the
nearest comparable price where there is no market value.

## What this changes in the product

The transfer feature as built writes two stock-ledger rows and charges nothing.
**That is correct only for same-GSTIN transfers**, which is the common kirana case:
two counters in one shop, or two shops in one city on one registration.

It is **wrong for a cross-GSTIN transfer**, which is a sale in the eyes of the law
and needs a tax invoice, GST, and a place-of-supply decision. Shipping the current
behaviour to a chain crossing state lines would silently under-report tax.

So a store must carry its **GSTIN**, and a transfer must branch on whether the two
locations sit under the same one:

```
same GSTIN      → stock movement only, delivery challan, no tax        (built)
different GSTIN → deemed supply: tax invoice + GST + e-way bill        (NOT built)
```

Until the cross-GSTIN path exists, the app must **refuse** a transfer between
locations with different GSTINs rather than record it as untaxed — an unsupported
operation that is blocked is a limitation, whereas one that silently produces a
wrong tax position is a liability.

## What I could not establish

- No CBIC/government source was read. TLS on `taxinformation.cbic.gov.in` still
  fails.
- The exact e-way bill threshold varies by state for **intra**-state movement;
  ₹50,000 is the general figure and some states differ. Not researched per state.
- Whether a delivery challan has a prescribed format we must match.
- Input tax credit treatment on a cross-GSTIN transfer (the receiving branch
  claims credit) — mechanically relevant only when we build that path.
- Composition-scheme interaction beyond "must be uniform across branches".

## Sources

- https://tallysolutions.com/gst/got-two-or-more-branches-in-the-same-state-find-out-if-you-need-multiple-gst-registration-multiple-gstin/
- https://tallysolutions.com/gst/multi-gst-registration-in-different-states/
- https://cleartax.in/s/how-to-calculate-the-taxable-value
- https://taxguru.in/goods-and-service-tax/stock-transfers-gst-rules-compliance.html
- https://getswipe.in/blog/article/gst-on-stock-transfer
- https://www.gimbooks.com/blog/e-way-bill-branch-transfer-between-gstins/

**Confidence: medium-high on the shape** — the same-GSTIN/different-GSTIN split is
stated identically across every source. **Low on thresholds and formats**, which
vary by state and were not checked against a government page.
