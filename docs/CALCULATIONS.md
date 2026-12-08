# Calculations

Every number this system shows, and exactly how it is derived — with the traps that
multi-store introduces. Regulatory basis in `RESEARCH/002` (GST rates) and
`RESEARCH/006` (multi-store GST).

**The one rule underneath all of it:** money is an integer count of paise. There is
no float anywhere in this path. Rounding happens in exactly one function,
`divRoundHalfUp`, and only where this document says it does.

---

## 1. A line

Order matters and is not negotiable.

```
1. price     = resolve(store override → item wholesale → party tier → qty break → retail)
2. gross     = round(unitPrice × qtyMilli / 1000)          ← one rounding
3. charged   = gross − discount                             ← discount BEFORE tax
4. tax split = computeTax(charged, rate, mode)
```

**Step 3 before step 4 is the whole game.** On an inclusive price the tax falls with
the discount. Computing tax first and subtracting the discount afterwards overstates
tax — measured: **₹0.95 too much** on a ₹240 line at 5% with a ₹20 discount.

### The tax split, by mode

```
INCLUSIVE   taxable = round(charged × 10000 / (10000 + rateBp))
            tax     = charged − taxable          ← by SUBTRACTION, so it is exact
            gross   = charged

EXCLUSIVE   taxable = charged
            tax     = round(charged × rateBp / 10000)
            gross   = taxable + tax

NONTAX      taxable = charged, tax = 0, gross = charged
            (shop not registered, or composition scheme — RESEARCH/006)
```

Deriving inclusive tax by subtraction guarantees `taxable + tax == gross` **exactly**,
so the customer's printed total is always the clean MRP with no residual.

### CGST / SGST / IGST

Intra-state splits the tax in half; inter-state charges IGST alone. Never both.

```
intra   cgst = round(tax / 2)      sgst = tax − cgst      igst = 0
inter   igst = tax                 cgst = sgst = 0
```

`sgst = tax − cgst` rather than a second rounding, so the halves always sum back to
`tax`. **They are therefore not always equal**: rounding per line puts the odd paise
on CGST, so across an N-line bill `|cgst − sgst| ≤ N`. That is correct, not a bug —
see `HISTORY.md`.

---

## 2. A bill

A bill-level discount ("10% off") is one number to the customer but must land on
lines, because tax is per line.

```
discountTotal = PERCENT ? round(Σ gross × bp / 10000) : the flat amount
perLine       = allocate by LARGEST REMAINDER, so Σ perLine == discountTotal exactly
```

Then per line as in §1, and:

```
subtotal  = Σ line.grossBeforeDiscount
taxable   = Σ line.taxable
tax       = Σ line.tax
roundOff  = optional: nearest rupee on (taxable + tax)
total     = taxable + tax + roundOff
```

**The invoice total is the sum of rounded lines, never the rounding of a sum.**
Otherwise the printed total disagrees with the line items — the first thing a
customer notices.

`total = taxable + tax + round_off` is enforced by the database as a `CHECK`, and
holds in all three modes. An earlier draft used
`subtotal − discount + tax + round_off`, which double-counts tax on an inclusive
bill (`HISTORY.md`).

---

## 3. Stock

Never a stored counter.

```
stock(location, item) = Σ delta of every movement for that item AT THAT LOCATION
```

Movements: `OPENING`, `PURCHASE`, `SALE` (negative), `ADJUSTMENT`, `TRANSFER_IN`,
`TRANSFER_OUT`.

A sale at a store deducts from **that store's location**. Two stores sharing a
location therefore see one pool immediately; separate locations never affect each
other (ADR-013).

### Transfers

Two rows sharing a `transferId` — out of the source, into the destination, written
together. Stock is never in limbo, and:

```
Σ stock across all locations is CONSERVED by a transfer
```

**The tax treatment depends on the GSTIN, not the distance** (`RESEARCH/006`):

| | Same GSTIN | Different GSTIN |
|---|---|---|
| Is it a supply? | No | **Yes — "distinct persons"** |
| Document | Delivery challan | **Tax invoice** |
| Tax | None | GST; IGST if interstate |
| E-way bill | If > ₹50,000 | If > ₹50,000 |

Only the same-GSTIN path is built. A cross-GSTIN transfer is **refused**, because
recording a deemed supply as an untaxed movement under-reports tax.

---

## 4. Khata

```
balance(party) = Σ (DEBIT ? +amount : −amount)
```

Never stored. A stored balance drifting from its entries is the single most common
"your app says the wrong amount" complaint. Corrections are reversing entries, so
the sum stays the definition.

Khata is **org-level, not per store**: a customer who owes money at MG Road owes the
business, and paying at Kothrud must clear it. Do not scope a balance to a store.

---

## 5. Per-store P&L

Every figure below is computed **from that store's invoices alone** — `invoice.storeId`
is the filter.

```
Revenue       = Σ invoice.taxable                 ← EXCLUDES tax
COGS          = Σ line.cost (captured at sale)
Gross profit  = Revenue − COGS
Expenses      = Σ expense.amount WHERE expense.storeId = this store
                (rent belongs to one outlet, not spread across the group)
Net profit    = Gross profit − Expenses
Net margin    = Net profit / Revenue
```

**Tax is not revenue.** GST is collected on behalf of the government; counting it
inflates every store's turnover and every margin.

**COGS uses the cost captured on the invoice line**, not today's cost price.
Re-pricing history when a supplier changes their rate would silently rewrite past
profit.

---

## 6. Aggregating across stores — where this goes wrong

The Dashboard appears only when there is more than one store. Three different rules
apply, and using the wrong one is how these numbers get quietly wrong.

### (a) Sums — safe to add

Revenue, COGS, gross profit, expenses, net profit, bill count, units sold.

```
group.revenue = Σ store.revenue
```

Every invoice belongs to exactly one store, so there is no double counting.

### (b) Ratios — must be RECOMPUTED, never averaged

```
WRONG   groupMargin = average(store margins)
RIGHT   groupMargin = groupNetProfit / groupRevenue
```

Averaging percentages weights a ₹5,000 store the same as a ₹5,00,000 one. Same for
average bill value: recompute as `groupRevenue / groupBillCount`.

### (c) Stock — must be DEDUPLICATED by location

This is the multi-store trap.

```
WRONG   groupStock = Σ over stores of stock(store.location, item)
RIGHT   groupStock = Σ over DISTINCT locations of stock(location, item)
```

Two stores sharing a pool would otherwise report **double** the stock that exists.
Aggregate over locations, never over stores.

Likewise stock value: `Σ over distinct locations (qty × cost)`.

### (d) GST liability — per GSTIN, not per store

Several stores in one state usually sit on **one registration** (`RESEARCH/006`), so
the return is filed per GSTIN. Grouping output tax by store gives a number that
matches no return anybody files.

```
outputTax(gstin) = Σ invoice.tax  over every store carrying that GSTIN
```

A store with no GSTIN (unregistered, `NONTAX`) contributes nothing and must be
excluded rather than counted as zero-rated — they are different things.

---

## 7. What each screen shows

| Screen | Scope | Note |
|---|---|---|
| Billing | Current store | Stock from its location; series from the store |
| Inventory | Current store's **location** | Shared pool appears identically in both stores |
| Khata | **Organisation** | A debt is owed to the business |
| Sales | Current store | Filter by `invoice.storeId` |
| P&L | Current store | §5. Expenses recorded here belong to this store |
| **Dashboard** | **All stores** | Only when > 1 store. §6 rules apply |

A screen must always say which scope it is showing. A number without a scope is
worse than no number, because it looks authoritative.

---

## 8. Verified

These are property-tested in `packages/domain` (63 tests) or checked live. The
database now holds stock at the same grain this document describes — migration
0004 moved `stock_ledger` and `stock_levels` onto `location_id`, so §6(c) is
enforced by the schema and not only by discipline in the client:

- `taxable + tax == gross` exactly, in inclusive mode, across all slabs
- `cgst + sgst + igst == tax`, and `|cgst − sgst| ≤ line count`
- `Σ allocated discount == discountTotal` exactly
- discount before tax is cheaper than after — measured at ₹0.95 on the worked case
- `parse(format(x)) == x` for every amount
- stock is conserved across a transfer
- selling at one store moves a shared pool and leaves a separate one untouched
  (verified live: 48 → 45 shared, separate untouched)

**Not yet verified:** cross-GSTIN transfer treatment (not built), per-state e-way
bill thresholds, and every figure in `RESEARCH/006`, which is secondary-sourced.
