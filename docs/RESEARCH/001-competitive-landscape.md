# 001 — Competitive landscape: Indian retail billing & khata software

**Fetched: 2026-09-08. All findings below are from search-result summaries, not primary
product pages** — `vyaparapp.in/pricing` returned only metadata to the fetcher, so no
competitor pricing page was read directly. Treat every price as indicative.
See `docs/ASSUMPTIONS.md` A-001.

## Question

Who already serves the Indian retail store owner, what do they charge, and where do
they fail? We only get to be worth building if there is a real gap.

## The field

Three distinct product shapes compete for the same shop owner.

### 1. Billing / GST accounting (the incumbents)

**Vyapar** — primarily an *offline desktop* product with a mobile companion.
Strengths: barcode integration, expense tracking, auto transaction SMS, import/export,
straightforward GST billing. Listed at roughly ₹4,399–4,799/year discounted (from
₹7,499–9,099) for Silver/Gold desktop+mobile tiers.

**myBillBook** — cloud-native, multi-device with real-time sync. Strengths: 50+ invoice
customisation options, one-click e-invoicing and e-way bills, multi-godown inventory
with stock adjustments and low-stock reminders. Roughly ₹3,490/yr (Diamond),
₹3,990/yr (Platinum, adds desktop app + godown management), Enterprise from ~₹570/mo.

**Marg ERP, GoFrugal, Ginesys, Zoho Books/Inventory, Lightspeed, Shopify POS** — heavier
ERP/POS platforms. Marg and GoFrugal are entrenched in pharmacy and grocery
distribution. Zoho is the budget cloud-suite option. Lightspeed and Shopify are
Western products that cost more and fit Indian tax/print habits less well.

### 2. Digital ledger / khata (the free land-grab)

**Khatabook** — freemium; digital ledger + payments, monetising via subscriptions,
lending and transaction income. Estimated $120M+ annual revenue as of early 2026,
present in nearly every Indian district.

**OkCredit** — same category, $84.9M raised across 4 rounds, ~142 employees as of
May 2026.

The strategic lesson here is the important one: **the khata category gave software away
free to acquire merchants, intending to monetise through lending, and lending did not
pay.** Small ticket sizes, unreliable merchant data and a thin digital footprint
pushed back credit monetisation. Some percentage was meant to convert to paid
features; mostly it did not.

### 3. Storefront / catalog builders

**Dukaan, Bikayi, DotPe, Swipe, Refrens** — catalog-first, order-taking over WhatsApp.
Generally weaker on inventory and accounting depth.

## What users actually complain about

From aggregated review sources (Techjockey, SoftwareAdvice, GetApp), the recurring
complaints against the incumbents cluster tightly:

- **Sync and data mismatch.** Users must manually refresh; updates land on one device
  and not others; previous entries mismatch.
- **Data loss.** Reports of data wiping on logout/login, and loss after extended use.
- **Support degradation.** Repeated "it is not the same as before" sentiment;
  unresolved barcode/printing issues.
- **Rough edges.** Date format changes are hard; banking integration is weak.

Positive sentiment concentrates on billing speed, WhatsApp invoice sharing, and
GST return accuracy.

## The gap this project aims at

Reading the complaints and the business models together:

1. **Sync correctness is the number one product risk and the number one differentiator.**
   The complaints are not about missing features — they are about *the software losing
   or mangling data*. A platform that can prove it never loses a bill wins on the exact
   axis where the incumbents are weakest.

2. **Freemium-to-lending is a proven failure path.** Do not plan revenue on credit.
   Charge for software, honestly, from early. The market has demonstrated it will pay
   ₹3,500–5,000/year.

3. **Offline is a desktop-only feature today.** Vyapar gives offline but is desktop-first
   with weak sync; myBillBook gives sync but is cloud-dependent. Nobody in this list
   convincingly delivers *offline-first with trustworthy sync on a cheap Android
   device*. That is the wedge.

4. **Nobody markets staff-permission granularity**, despite margin visibility being a
   well-known adoption blocker.

## Pricing implication

Anchor: ₹3,490–4,799/year is the established willingness-to-pay band for a single shop.
A per-store price near ₹3,999/year with a genuinely usable free tier (single store,
capped monthly bills) is defensible. Multi-store owners are the margin.

## What I could not find

- No primary pricing page was successfully fetched; all prices are secondary.
- No churn, retention or CAC figures for any competitor.
- No evidence of a 2026 shutdown or pivot for Khatabook or OkCredit.
- No independent measurement of competitor sync reliability — the complaints are
  qualitative review text, not instrumented data.

## Sources

- https://www.techjockey.com/compare/khatabook-vs-mybillbook-accounting-software-vs-vyapar
- https://mybillbook.in/s/mybillbook-vs-vyapaarapp/
- https://www.techjockey.com/reviews/vyapar
- https://www.softwareadvice.com/accounting/vyapar-profile/reviews/
- https://vanij.ewus.in/blog/billing-app-pricing-compared/
- https://themorningcontext.com/internet/khatabook-cant-lend-enough-to-justify-its-valuation
- https://tracxn.com/d/companies/khatabook/
- https://tracxn.com/d/companies/okcredit/
- https://posbytz.com/en/blog/top-10-retail-billing-software-in-india/

**Confidence: medium.** Competitor feature sets and the strategic read are well
supported. Prices are secondary-source and may be stale.
