# Data model

Postgres 17. Every amount is `bigint` paise. Every tenant-owned table has `org_id`
and an RLS policy. This is the spine, not the complete schema — but the shape here
is what the migrations must follow.

## Conventions

| Rule | Reason |
|---|---|
| Primary keys are UUIDv7 | Time-sortable, generatable offline on the device, no central sequence |
| Money columns are `bigint`, suffixed `_paise` | The suffix makes a float mistake visible in review |
| `event_time` = when it happened in the shop; `recorded_at` = when we learned it | Reports that confuse these are wrong. An offline bill has `event_time` hours before `recorded_at` |
| Joins use internal UUIDs only | Never SKU, barcode, phone or GSTIN — all of which change |
| Soft delete via `deleted_at`, never `DELETE` | Financial history must survive |

---

## Tenancy and identity

```sql
CREATE TABLE orgs (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  legal_name      text NOT NULL,
  gstin           text,                      -- nullable: many small shops are unregistered
  einvoice_obligated boolean NOT NULL DEFAULT false,  -- sticky once true; see RESEARCH/002
  plan            text NOT NULL DEFAULT 'free',
  price_inclusive_default boolean NOT NULL DEFAULT true,  -- see §Price mode
  created_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz
);

CREATE TABLE stores (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id     uuid NOT NULL REFERENCES orgs(id),
  name       text NOT NULL,
  address    jsonb NOT NULL DEFAULT '{}',
  state_code text,                           -- drives CGST/SGST vs IGST
  price_inclusive_default boolean,           -- NULL = inherit from org
  deleted_at timestamptz
);

-- Users are global; one person may work at several orgs.
CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  email         text UNIQUE NOT NULL,        -- email is the login; OTP-coded
  full_name     text NOT NULL,
  password_hash text,                        -- scrypt (see ADR-010 note)
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE memberships (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id      uuid NOT NULL REFERENCES orgs(id),
  store_id    uuid REFERENCES stores(id),    -- NULL = all stores in the org
  user_id     uuid NOT NULL REFERENCES users(id),
  role        text NOT NULL,
  permissions text[] NOT NULL DEFAULT '{}',  -- grants beyond the role preset
  revoked_at  timestamptz,
  UNIQUE (org_id, store_id, user_id)
);
```

`memberships` is read on every request. It is the reason permissions are never
trusted from a JWT: revocation must be immediate.

---

## Time-versioned tax

The 2025 slab change is why this is a table and not an enum.

```sql
CREATE TABLE tax_rates (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  hsn_code      text NOT NULL,
  rate_bp       integer NOT NULL,            -- basis points: 5% = 500, 18% = 1800
  cess_bp       integer NOT NULL DEFAULT 0,
  effective_from date NOT NULL,
  effective_to   date,                       -- NULL = still in force
  source_note    text NOT NULL,              -- the notification this came from
  EXCLUDE USING gist (
    hsn_code WITH =,
    daterange(effective_from, effective_to, '[)') WITH &&
  )                                          -- no overlapping periods, enforced
);
```

Rates are basis points, not percentages — integer arithmetic all the way down.
The exclusion constraint makes overlapping rate periods impossible to insert, which
is the failure mode that silently produces two different answers for one date.

---

## Catalog and stock

```sql
CREATE TABLE items (
  id                uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id            uuid NOT NULL REFERENCES orgs(id),
  sku               text NOT NULL,
  barcode           text,
  name              text NOT NULL,
  hsn_code          text,
  unit              text NOT NULL DEFAULT 'PCS',
  cost_paise        bigint NOT NULL DEFAULT 0,   -- visible only with cost.view
  price_paise       bigint NOT NULL DEFAULT 0,   -- retail. The default tier
  wholesale_price_paise bigint,                  -- NULL = no wholesale rate for this item
  wholesale_min_qty numeric(14,3),               -- NULL = never automatic on quantity
  is_price_inclusive boolean,                  -- NULL = inherit from store/org. See §Price mode
  min_stock         numeric(14,3) NOT NULL DEFAULT 0,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  deleted_at        timestamptz,
  UNIQUE (org_id, sku)
);
CREATE INDEX ON items USING gin (org_id, name gin_trgm_ops);   -- fuzzy search, no Elasticsearch
```

**Stock is not a column.** It is the sum of an append-only ledger:

```sql
CREATE TABLE stock_ledger (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id      uuid NOT NULL REFERENCES orgs(id),
  store_id    uuid NOT NULL REFERENCES stores(id),
  item_id     uuid NOT NULL REFERENCES items(id),
  delta       numeric(14,3) NOT NULL,        -- signed; negative for a sale
  reason      text NOT NULL,                 -- SALE, PURCHASE, ADJUSTMENT, DAMAGE, RETURN
  ref_type    text, ref_id uuid,
  event_time  timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  user_id     uuid REFERENCES users(id)
);
CREATE INDEX ON stock_ledger (org_id, store_id, item_id, event_time DESC);

-- Current stock is a projection, rebuildable from the ledger at any time.
CREATE TABLE stock_levels (
  org_id   uuid NOT NULL, store_id uuid NOT NULL, item_id uuid NOT NULL,
  qty      numeric(14,3) NOT NULL DEFAULT 0,
  as_of_seq bigint NOT NULL,
  PRIMARY KEY (org_id, store_id, item_id)
);
```

The prototype kept `products.stock_qty` *and* a `stock_logs` table — two sources of
truth that drift apart the first time a write fails halfway. Here the ledger is the
truth and `stock_levels` is a cache that can be dropped and rebuilt.

---

## Invoices

```sql
CREATE TABLE invoice_series (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id        uuid NOT NULL REFERENCES orgs(id),
  store_id      uuid NOT NULL REFERENCES stores(id),
  device_code   text NOT NULL,               -- 1-2 chars
  prefix        text NOT NULL,               -- 1-3 chars
  fin_year      text NOT NULL,               -- '2627'
  next_seq      integer NOT NULL DEFAULT 1,
  UNIQUE (org_id, store_id, device_code, fin_year),
  CHECK (length(prefix) + length(device_code) + length(fin_year) + 7 <= 16)
);

-- Blocks handed to a device so it can bill offline. See ARCHITECTURE.md §6.
CREATE TABLE invoice_number_blocks (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id       uuid NOT NULL REFERENCES orgs(id),
  series_id    uuid NOT NULL REFERENCES invoice_series(id),
  device_id    uuid NOT NULL,
  seq_from     integer NOT NULL,
  seq_to       integer NOT NULL,
  issued_at    timestamptz NOT NULL DEFAULT now(),
  exhausted_at timestamptz
);

CREATE TABLE invoices (
  id              uuid PRIMARY KEY,          -- UUIDv7 generated on the device
  org_id          uuid NOT NULL REFERENCES orgs(id),
  store_id        uuid NOT NULL REFERENCES stores(id),
  invoice_no      text NOT NULL,
  series_id       uuid NOT NULL REFERENCES invoice_series(id),
  party_id        uuid REFERENCES parties(id),

  subtotal_paise  bigint NOT NULL,          -- line amounts before discount; display only
  discount_paise  bigint NOT NULL DEFAULT 0,
  taxable_paise   bigint NOT NULL,          -- what tax was charged on, after discount
  tax_paise       bigint NOT NULL,
  round_off_paise bigint NOT NULL DEFAULT 0, -- explicit, never implicit
  total_paise     bigint NOT NULL,

  -- e-invoicing: nullable from day one so it is never a backfill of live records
  irn             text, ack_no text, ack_date timestamptz, signed_qr text,

  price_inclusive boolean NOT NULL,          -- resolved mode, snapshotted. See §Price mode
  status          text NOT NULL DEFAULT 'ISSUED',   -- ISSUED | CANCELLED
  event_time      timestamptz NOT NULL,
  recorded_at     timestamptz NOT NULL DEFAULT now(),
  device_id       uuid NOT NULL,
  created_by      uuid NOT NULL REFERENCES users(id),
  seq             bigint NOT NULL,           -- per-org monotonic, drives sync pull

  UNIQUE (org_id, invoice_no),
  -- Holds in BOTH price modes. An earlier draft used
  --   total = subtotal - discount + tax + round_off
  -- which is only true for tax-EXCLUSIVE pricing: with inclusive pricing the
  -- subtotal already contains the tax, so that form double-counts it.
  CHECK (total_paise = taxable_paise + tax_paise + round_off_paise)
);
```

That `CHECK` is the cheapest bug-catcher in the schema. The prototype stored a
client-supplied `grand_total` that nothing ever verified; here the database itself
refuses an invoice whose parts do not add up.

Invoices are **never updated**. A cancellation writes `status = 'CANCELLED'` and a
credit note is a separate document.

```sql
CREATE TABLE invoice_lines (
  id                uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id            uuid NOT NULL REFERENCES orgs(id),
  invoice_id        uuid NOT NULL REFERENCES invoices(id),
  item_id           uuid NOT NULL REFERENCES items(id),
  -- snapshots: the invoice must reprint identically in five years
  item_name         text NOT NULL,
  hsn_code          text,
  qty               numeric(14,3) NOT NULL,
  unit_price_paise  bigint NOT NULL,          -- as quoted, in the line's price mode
  price_inclusive   boolean NOT NULL,         -- snapshot: how tax was derived here
  price_tier        text NOT NULL,            -- RETAIL | WHOLESALE | OVERRIDE
  list_price_paise  bigint NOT NULL,          -- the tier's price before any override
  cost_paise        bigint NOT NULL,          -- margin at time of sale
  discount_paise    bigint NOT NULL DEFAULT 0,
  tax_rate_id       uuid NOT NULL REFERENCES tax_rates(id),   -- the rate that applied
  rate_bp           integer NOT NULL,
  taxable_paise     bigint NOT NULL,
  cgst_paise        bigint NOT NULL DEFAULT 0,
  sgst_paise        bigint NOT NULL DEFAULT 0,
  igst_paise        bigint NOT NULL DEFAULT 0,
  total_paise       bigint NOT NULL
);
```

Snapshotting name, HSN and rate onto the line is the one thing the prototype got
right and it is preserved here, extended with `tax_rate_id` so the reprint is
provably the rate that was in force.

---

## Price tiers — retail and wholesale

Many shops sell at a counter and to small businesses from the same stock, at
different prices. `price_paise` is retail; `wholesale_price_paise` is the second
tier and is nullable, because most items never have one.

### How a price is chosen

At billing time, first match wins:

```
1. Manual override      -- requires price.override; audited
2. Party's tier         -- party.price_tier = 'WHOLESALE'
3. Quantity break       -- qty >= item.wholesale_min_qty
4. Retail               -- item.price_paise
```

Steps 2 and 3 are **automatic** — a cashier billing a known wholesale customer needs
no special permission, because the shop already decided that relationship. Manually
switching a walk-in onto the wholesale tier requires `price.wholesale`, and an
arbitrary price requires `price.override`. Those are different acts: one applies a
rate the owner set, the other invents one.

If a tier resolves to `NULL` (no wholesale price on that item), it falls through to
retail rather than failing. A missing wholesale rate must never block a sale.

### What the line records

`price_tier` and `list_price_paise` are snapshotted, so a report can answer "how much
of last month was wholesale, and at what margin" without re-deriving anything, and so
an override is visible as the gap between `list_price_paise` and `unit_price_paise`.

### Interaction with price mode

Deliberate and important: **wholesale is commonly quoted tax-exclusive while retail is
MRP-inclusive**, because the wholesale buyer is usually GST-registered and wants the
taxable value shown. The two settings are independent — the tier chooses *which*
price, the mode chooses *how tax is derived from it* — and both are snapshotted per
line. A shop can bill retail-inclusive and wholesale-exclusive on the same day.

### Interaction with cost

The below-cost warning compares against the **resolved tier price**, not the retail
price. A wholesale rate below cost is exactly the mistake worth catching. The warning
is silent for users without `cost.view`, so it never leaks margin.

### Not in v1

Named price lists beyond these two tiers, per-party negotiated prices, and
percentage-based tier rules. `price_tier` is text rather than a boolean specifically
so a third tier can be added without a migration.

## Price mode — tax-inclusive or tax-exclusive

Indian retail quotes MRP, which is **tax-inclusive**: the printed price already
contains the GST, and tax is *extracted* from it. But the same shop billing a
GST-registered buyer usually needs **tax-exclusive** presentation, with the taxable
value and tax shown separately. Both must work, on the same day, in the same shop.

### Precedence

Resolved at billing time, most specific wins:

```
invoice override  →  item.is_price_inclusive  →  store.price_inclusive_default
                                              →  org.price_inclusive_default  (NOT NULL, default true)
```

Only the org level is `NOT NULL`; every level below is nullable and `NULL` means
inherit. So a shop changes its convention in one place, an outlet or an item can
differ, and a single B2B bill can override everything.

### It is snapshotted, and that is the point

`invoices.price_inclusive` and `invoice_lines.price_inclusive` record the mode that
was **actually used**. They are not derived at read time.

If an item later flips from inclusive to exclusive, a reprint of last year's invoice
must still show what the customer was handed. This is the same rule as
`tax_rate_id` on the line, and for the same reason: an issued document does not
change because a setting changed.

### The arithmetic

Integer paise throughout, rounding applied once per line.

```
inclusive:  gross    = unit_price * qty  -  discount
            taxable  = round(gross * 10000 / (10000 + rate_bp))
            tax      = gross - taxable            -- exact by construction, no residual

exclusive:  taxable  = unit_price * qty  -  discount
            tax      = round(taxable * rate_bp / 10000)
            gross    = taxable + tax
```

Deriving `tax` by subtraction in the inclusive case is deliberate: it guarantees
`taxable + tax == gross` exactly, so the customer's total is always the clean printed
figure and no rounding residual can appear on a line.

### Two traps this design closes

1. **Discount must be applied before tax is extracted, not after.** Discounting an
   inclusive price reduces the gross, so the tax falls with it. Subtracting a discount
   after computing tax overstates the tax and produces a bill that does not
   reconcile. Both formulas above take the discount first.
2. **Which number is clean flips with the mode.** Inclusive gives a clean total and a
   messy taxable value; exclusive gives a clean taxable and a messy total. The
   `round_off` residual therefore lands in different places, and the receipt layout
   differs — inclusive receipts print "inclusive of GST", exclusive receipts print
   taxable and tax as separate columns.

### Changing the default

Changing `price_inclusive_default` **never rewrites history and never silently
reprices stock.** It applies to invoices issued after the change. The UI must state
plainly whether a price field is being entered inclusive or exclusive, because the
same number means two different things and a mistaken switch is a pricing error
across the whole catalogue.

## Khata (credit ledger) and parties

```sql
CREATE TABLE parties (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id     uuid NOT NULL REFERENCES orgs(id),
  kind       text NOT NULL,                  -- CUSTOMER | SUPPLIER
  name       text NOT NULL,
  price_tier text NOT NULL DEFAULT 'RETAIL', -- RETAIL | WHOLESALE. See §Price tiers
  phone_enc  bytea,                          -- encrypted per-subject; see below
  phone_hash text,                           -- blind index for lookup
  gstin      text,
  deleted_at timestamptz,
  UNIQUE (org_id, phone_hash)
);

CREATE TABLE khata_entries (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id      uuid NOT NULL REFERENCES orgs(id),
  party_id    uuid NOT NULL REFERENCES parties(id),
  direction   text NOT NULL,                 -- DEBIT (they owe) | CREDIT (they paid)
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  ref_type    text, ref_id uuid,
  note        text,
  event_time  timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  reverses_id uuid REFERENCES khata_entries(id)   -- corrections are reversals
);
```

**A balance is never stored.** It is `SUM(CASE direction WHEN 'DEBIT' THEN amount
ELSE -amount END)`, cached in a projection. A stored balance is the single most
common source of "the app says I'm owed the wrong amount", which is precisely the
complaint category that sinks these products.

### DPDP and the right to erasure

The khata module holds personal data of **the shop's customers** — people who never
signed up with us. DPDP Rules 2025 carry a hard deadline of **13 May 2027**
(`docs/RESEARCH/002`), and erasure conflicts with a legally-retained financial record.

Resolution: **crypto-shredding.** Personal fields (`phone_enc`, and name where
possible) are encrypted with a per-party data key. Erasure destroys the key. The
financial rows survive for tax retention; the identity becomes unrecoverable.
`phone_hash` is a keyed blind index for lookup and is destroyed with the key.

This has to be in the first migration. Retrofitting encryption onto a live PII column
across 100,000 tenants is a project, not a patch.

---

## Audit and sync

```sql
CREATE TABLE audit_log (
  id         bigserial PRIMARY KEY,
  org_id     uuid NOT NULL,
  user_id    uuid, device_id uuid,
  action     text NOT NULL,                  -- e.g. 'price.override'
  target     text, target_id uuid,
  before     jsonb, after jsonb,
  at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sync_commands (
  id          uuid PRIMARY KEY,              -- the device's ULID = idempotency key
  org_id      uuid NOT NULL,
  device_id   uuid NOT NULL,
  type        text NOT NULL,
  result      text NOT NULL,                 -- applied | duplicate | rejected
  reason      text,
  applied_at  timestamptz NOT NULL DEFAULT now()
);
```

`sync_commands` is what makes retries free: a replayed ULID returns the original
outcome instead of creating a second invoice.

---

## RLS, applied uniformly

```sql
-- for every tenant-owned table:
ALTER TABLE <t> ENABLE ROW LEVEL SECURITY;
ALTER TABLE <t> FORCE  ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON <t>
  USING      (org_id = current_setting('app.org_id')::uuid)
  WITH CHECK (org_id = current_setting('app.org_id')::uuid);
```

`tools/rls-audit.ts` enumerates `information_schema`, and fails CI on any table that
has an `org_id` column but no `FORCE`d policy. Adding a table without isolation
should be impossible to merge, not merely discouraged.
