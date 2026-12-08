# Glossary

Domain terms, for anyone reading this codebase without an Indian retail background.

## Retail and trade

**Kirana** — a small independent neighbourhood grocery shop. The archetypal customer.

**Khata** (खाता) — a ledger. Traditionally a paper book where a shopkeeper records
what regular customers owe. Digitising it is the wedge that Khatabook and OkCredit
used to reach millions of merchants.

**Godown** — a warehouse or storeroom. Modelled here as a `store` with no billing.

**MRP** — Maximum Retail Price, printed on the pack and legally the ceiling.
Indian retail quotes prices **tax-inclusive**, which is why tax is extracted from the
price rather than added to it.

**Walk-in customer** — an unidentified buyer. The default party on a bill.

## Tax

**GST** — Goods and Services Tax. India's unified indirect tax, from 2017.

**GST 2.0** — the September 2025 reform that collapsed the slabs from
{0, 5, 12, 18, 28} to {0, 5, 18, 40}, effective 22 September 2025. The reason tax
rates are time-versioned rows in this system rather than constants.

**CGST / SGST / IGST** — Central, State, and Integrated GST. A sale within one state
splits into CGST + SGST; a sale across states is IGST. Determined by comparing the
store's `state_code` with the customer's.

**Cess** — an additional levy on some goods, on top of GST.

**GSTIN** — the 15-character GST registration number. Many small shops are
unregistered, so it is nullable and never required at signup.

**HSN code** — Harmonised System of Nomenclature. The product classification that
determines the tax rate.

**AATO** — Aggregate Annual Turnover. Determines which compliance obligations apply.
Above ₹5 crore triggers e-invoicing.

**E-invoicing / IRP / IRN** — invoices above the threshold must be registered with an
Invoice Registration Portal, which returns an Invoice Reference Number and a signed
QR code. Not a v1 feature; the fields exist in the schema from day one so it is never
a backfill of live records.

**E-way bill** — a document required for moving consignments above ₹50,000.

**Composition scheme** — a simplified GST regime for small taxpayers. **Not yet
researched** (`ASSUMPTIONS.md`).

**Rule 46(b)** — the CGST rule governing invoice serial numbers: at most 16
characters, consecutive, unique per financial year, one or multiple series. The
multiple-series allowance is what makes offline billing legal (ADR-005).

**Financial year** — 1 April to 31 March in India. `2627` means FY 2026-27. Invoice
numbering resets here, not on 1 January.

## Regulation

**DPDP** — Digital Personal Data Protection Act 2023 and Rules 2025. India's privacy
law. Hard compliance deadline 13 May 2027.

**Data Fiduciary / Data Processor** — DPDP's terms for controller and processor. We
are Fiduciary for the shop owner's account data, Processor for their customers' data.

**Data Principal** — the individual the data is about.

## System terms

**Org / tenant** — one business. The billing account and the RLS isolation boundary.

**Store** — one outlet or godown within an org.

**Series** — an invoice numbering sequence. Each device owns one so it can bill
offline without colliding (ADR-005).

**Block** — a pre-allocated range of sequence numbers handed to a device.

**Outbox** — the device's durable queue of commands awaiting sync.

**Cursor / seq** — the per-org monotonic sequence driving resumable pull.

**Crypto-shredding** — satisfying an erasure request by destroying the encryption key
rather than deleting rows, so legally-retained financial records survive with the
identity unrecoverable.

**Projection** — a derived, rebuildable cache (`stock_levels`, khata balances). Never
a source of truth.

**Paise** — 1/100 of a rupee. All money is stored as an integer count of these.

**Lakh / crore** — 100,000 and 10,000,000. Indian digit grouping writes ₹1,23,456 —
not ₹123,456 — which is why the UI uses `Intl.NumberFormat('en-IN')`.
