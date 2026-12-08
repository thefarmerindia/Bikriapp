# 002 — Indian regulatory constraints that shape the schema

**Fetched: 2026-09-08.** Every fact here came from secondary sources. The CBIC primary
source for Rule 46 (`taxinformation.cbic.gov.in`) **failed to fetch: TLS certificate
chain could not be verified.** Nothing in this document has been read from a
government source. See `docs/ASSUMPTIONS.md` A-002 through A-005.

These are the facts that must be settled *before* the schema is written, because each
one is expensive to retrofit.

## 1. GST rate slabs changed in September 2025

The 56th GST Council meeting (3 September 2025) introduced "GST 2.0", effective
**22 September 2025**. The slab structure collapsed from {0, 5, 12, 18, 28} to
**{0, 5, 18, 40}**. Roughly 99% of items at 12% moved down to 5%; most at 28% moved
to 18%. The 40% rate is a demerit/luxury rate for pan masala, certain tobacco,
aerated beverages and luxury goods. Special rates of 0.25%, 1.5% and 3% for diamonds
and precious metals continue.

**What this means for the build:** a rate table with a hardcoded slab enum is already
wrong twice over. Rates are **time-versioned rows** keyed by HSN + effective date, and
a bill issued on 2025-09-01 must reprint with the rate that applied on 2025-09-01, not
today's rate. This is not hypothetical — this exact change happened last year, and any
invoice reprint or credit note against a pre-reform sale depends on it.

## 2. Invoice serial numbers — Rule 46(b), CGST Rules 2017

A tax invoice must carry a **consecutive serial number, not exceeding sixteen
characters, in one or multiple series**, containing alphabets, numerals, or the special
characters hyphen/dash `-` and slash `/`, **unique for a financial year**.

**What this means for the build:** this is the single most important constraint on the
offline design, and it is *permissive in exactly the way we need*.

- Numbers must be consecutive and unique per financial year.
- **Multiple series are explicitly allowed.**

Therefore an offline device cannot safely draw from one global counter (two offline
devices would collide), but it *can* own a dedicated series. The design that follows
from this is device-scoped series with pre-allocated blocks — see
`docs/ARCHITECTURE.md` §"Invoice numbering". Without the multiple-series allowance,
offline billing would be legally impossible, so this clause deserves primary-source
verification before any code is written.

Budget: 16 characters total. A series prefix, a financial-year marker and a sequence
must all fit. E.g. `A2/2627/000123` is 14 characters.

## 3. E-invoicing (IRP) threshold

Mandatory for GST-registered businesses with aggregate annual turnover (AATO) **above
₹5 crore** in *any* financial year since 2017-18. The threshold has been ₹5 crore since
1 August 2023. Applies to B2B, export, SEZ and deemed-export supplies.

Two subtleties that matter:

- **The obligation is sticky.** It attaches to the highest past turnover, not current
  turnover. Once crossed in any year from 2017-18, it persists even if turnover later
  falls. So the tenant record needs a `einvoice_obligated` flag that is set once and
  not derived from this year's sales.
- **AATO ≥ ₹10 crore carries a 30-day reporting window** — the invoice must reach the
  IRP within 30 days of issue.

**What this means for the build:** almost no v1 customer (a single kirana or
small retail store) will cross ₹5 crore. E-invoicing is therefore **not a v1 feature** —
but the invoice schema must carry nullable `irn`, `ack_no`, `ack_date`, `signed_qr`
fields from the first migration, because adding them later means backfilling live
financial records.

## 4. E-way bills

Generally required for consignment movement above ₹50,000. Not a v1 feature for
counter retail; relevant if wholesale/distribution customers are targeted later.
Schema hook only.

## 5. DPDP Act 2023 + DPDP Rules 2025 — this one has a deadline

The Digital Personal Data Protection Rules, 2025 were notified **13 November 2025**,
operationalising the 2023 Act. There is an 18-month phased timeline with a
**hard compliance deadline of 13 May 2027**.

This platform is squarely in scope. A khata module stores the names, phone numbers and
debt positions of the shop's customers — personal data of people who are not our users
and never signed up with us.

Obligations that shape the design:

- **Consent and notice.** Standalone, plain-language notices stating the specific
  purpose. We are a Data Processor for the shop's customer data and a Data Fiduciary
  for the shop owner's own data. That distinction must be written into the terms and
  reflected in who can export/delete what.
- **Purpose limitation, data minimisation, storage limitation.** Do not collect a
  customer's address for a ₹200 credit entry.
- **Breach notification** to affected individuals in plain language.
- **Children's data** requires verifiable parental consent — an argument for not
  collecting date of birth at all.
- **Data principal rights** — access, correction, erasure. Erasure conflicts with the
  append-only ledger: resolve it by **crypto-shredding PII** (personal fields encrypted
  per-subject; destroy the key on erasure) while the financial rows, which are legally
  required to be retained, survive with the identity redacted. This must be designed in
  from the first migration, not bolted on in 2027.

## What I could not find or verify

- **No primary government source was successfully read.** CBIC's site failed TLS
  verification on 2026-09-08.
- The exact HSN-digit reporting requirement by turnover band (4/6/8 digits) was not
  researched. Needed before the item master is finalised.
- Whether GST 2.0 changed any *invoice format* field requirements, as opposed to just
  rates.
- Composition scheme and reverse-charge handling — not researched, and both affect
  the tax engine.
- State-specific Shops & Establishments requirements — not researched.

## Sources

- https://cleartax.in/s/gst-rates
- https://www.cashfree.com/blog/new-gst-rates/
- https://tallysolutions.com/accounting/e-invoicing-rules-in-india/
- https://www.gimbooks.com/blog/e-invoice-limit-in-india/
- https://taxguru.in/goods-and-service-tax/commentary-tax-invoice-number-gst.html
- https://www.pib.gov.in/PressReleasePage.aspx?PRID=2190014
- https://www.ey.com/en_in/insights/cybersecurity/decoding-the-digital-personal-data-protection-act-2023
- https://www.privacyworld.blog/2025/11/india-passes-the-digital-personal-data-protection-rules-ushering-in-a-new-digital-age-in-india/

**Confidence: low-to-medium.** The shape of every constraint is consistent across
multiple independent secondary sources, which is reassuring. But tax and privacy law
is exactly the domain where a secondary source's paraphrase is not good enough.
**Every fact in this file must be confirmed against a government source before the
tax engine or the khata module is built.**
