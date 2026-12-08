# 005 — Verifying the blocking facts against primary sources

**Fetched: 2026-09-09.** This note exists to close, or honestly fail to close,
assumptions A-002 and A-003 from `docs/ASSUMPTIONS.md`, which gate the tax engine
and all invoice-numbering code.

## A-002 — GST slab structure: **VERIFIED**

**Source:** Recommendations of the 56th Meeting of the GST Council, PIB press
release, hosted on the GST Council's own domain.
https://gstcouncil.gov.in/sites/default/files/2025-09/press_release_press_information_bureau_0.pdf
(117-page PDF, extracted locally; "Posted On : 03 SEP 2025 10 : 39PM by PIB Delhi")

The document states the Council approved:

> "Rationalisation of the current 4-tiered tax rate structure into a citizen-friendly
> 'Simple Tax' - a 2 rate structure with a Standard Rate of 18% and a Merit Rate of
> 5%; a special de-merit rate of 40% for a select few goods and services"

It also lists many reductions **to NIL** (UHT milk, prepackaged paneer, Indian breads,
33 lifesaving drugs), confirming a zero rate remains.

**Settled:** the rate set is **{NIL, 5%, 18%, 40%}**. The pre-reform 12% and 28%
slabs are gone.

### What this source does NOT settle

Checked explicitly, and absent from the document:

- **The 22 September 2025 effective date does not appear anywhere in it.** The string
  "22nd September" / "22 September" does not occur. The press release announces
  recommendations; the effective date comes from the subsequent rate notifications,
  which were not read. Secondary sources are unanimous on 22 Sep 2025, but that date
  is still secondary.
- **The precious-metal rates (0.25%, 1.5%, 3%) are not mentioned.** Their continuation
  is unverified.
- Which specific HSN codes land in which slab — the annexures list many, but item-level
  mapping was not extracted.

**This is tolerable because rates are data, not code** (`DATA_MODEL.md` §tax_rates).
The engine computes from a time-versioned table; the effective date and HSN mapping
are rows to seed, and seeding them correctly is a separate, checkable task.

## A-003 — Rule 46(b) invoice numbering: **NOT VERIFIED**

**The authoritative source is not securely reachable.** CBIC's rules repository —

`https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/rules/cgst_rules/active/chapter6/rule46_v1.00.html`

— fails TLS certificate verification. Confirmed twice on two dates (2026-09-08 via the
fetcher, 2026-09-09 via `curl`, which reports it cannot establish a secure connection;
HTTP 000, 0 bytes). No search engine surfaced any other `.gov.in`-hosted copy of the
CGST Rules text.

**I did not disable certificate verification to read it.** That is not a defensible
habit, and the fact does not warrant it.

What every secondary source says, in wording consistent enough across six independent
sites to read as a direct quotation of the rule:

> a consecutive serial number not exceeding sixteen characters, in one or multiple
> series, containing alphabets or numerals or special characters - hyphen or dash and
> slash symbolised as "-" and "/" respectively, and any combination thereof, unique
> for a financial year

**Status: A-003 stays open.** The residual risk is not the wording — the corroboration
is strong — but whether it is current after amendments, and whether the
multiple-series allowance is qualified anywhere. ADR-005 rests on that allowance.

### How this changes the plan

It does not block `packages/domain`. The 16-character limit and the character set are
enforced as **validation rules over configuration**, and the arithmetic is unaffected
by whether a series is per-device or global. So the money engine is built now, and
the numbering *scheme* stays gated on A-003.

## Route to closing A-003

1. A CA or tax practitioner with a paid database (Taxmann, CCH) — the reliable route,
   and needed anyway for A-004 (series gaps).
2. The Gazette of India (`egazette.gov.in`) for the original notification and each
   amendment. Not attempted.
3. CBIC's certificate may be fixed later; recheck.

## Sources

- https://gstcouncil.gov.in/sites/default/files/2025-09/press_release_press_information_bureau_0.pdf (primary)
- https://www.pib.gov.in/PressReleasePage.aspx?PRID=2163560 (FAQs, 56th Council)
- https://taxguru.in/goods-and-service-tax/commentary-tax-invoice-number-gst.html (secondary)
- https://gstzen.in/a/tax-invoice-cgst-rule-46.html (secondary)

**Confidence: high on the slab set** (primary, quoted). **Medium on the effective
date** (secondary only). **Medium on Rule 46(b)** (secondary only, strongly
corroborated, authoritative source unreachable).
