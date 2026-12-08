# Assumptions

Everything here is **unverified against a primary source** and drives a design
decision. Each has a recheck date. Tax and privacy law is exactly where a secondary
source's paraphrase is not good enough.

| ID | Assumption | Basis | Risk if wrong | Recheck by |
|---|---|---|---|---|
| A-001 | Competitor pricing sits in the ₹3,490–4,799/year band | Secondary comparison sites. **No competitor pricing page was successfully fetched** — `vyaparapp.in/pricing` returned only metadata | Pricing strategy is anchored wrong; commercial only, not technical | 2026-12-01 |
| ~~A-002~~ | **VERIFIED 2026-09-09.** Rate set is {NIL, 5, 18, 40} | **Primary**: GST Council 56th meeting press release, quoted in `RESEARCH/005` | — | — |
| A-002a | The reform took effect **22 Sep 2025** | Secondary only — the date does not appear in the primary press release | Rate rows seeded with the wrong effective date; historical invoices reprice | Before seeding `tax_rates` |
| A-002b | Precious-metal rates (0.25%, 1.5%, 3%) continue | Not mentioned in the primary source | Jewellery retail computes wrong | Before any jewellery tenant |
| A-003 | Rule 46(b): serial ≤16 chars, consecutive, unique per financial year, multiple series permitted | Secondary only, six sources with identical wording. **CBIC's rules site fails TLS verification — confirmed twice, 2026-09-08 and 2026-09-09.** Certificate verification was NOT disabled to read it | ADR-005 collapses; offline billing is illegal as designed | **Before the numbering scheme ships.** Does not block `packages/domain` — see `RESEARCH/005` |
| A-004 | Gaps in a device's invoice series are acceptable if unused numbers are recorded as cancelled | Reasoning by analogy to physical invoice books. **No source.** | Offline billing may be non-compliant | **CA sign-off before launch** |
| A-005 | E-invoicing applies above ₹5 crore AATO and is not a v1 concern | Secondary sources, consistent | v1 customers unexpectedly need IRP integration. Mitigated: schema carries the fields already | 2027-01-01 |
| A-006 | DPDP hard compliance deadline is 13 May 2027; we are Processor for shop-customer data and Fiduciary for shop-owner data | Secondary; PIB release not read in full | Crypto-shredding design may be insufficient; penalties | 2026-11-01 |
| A-007 | A busy shop writes ~100 bills/day, so 100k tenants ≈ 115 writes/sec average | My own estimate. **No measurement.** | Stage-0 sizing is wrong. Cheap to correct — it is one VM | At 100 real tenants |
| A-008 | `backdrop-filter` on scrolling content drops frames on low-end Android | Well-established compositing behaviour, but **not profiled on target hardware** | ADR-009 is over-cautious and the UI could be richer | Profile on a real ₹8k tablet |
| A-009 | Hetzner has no India region (Mumbai announced July 2026) | Secondary, and time-sensitive | Cheaper hosting is available than ADR-006 assumes | 2026-10-01 |
| A-010 | WhatsApp utility templates cost ≈ ₹0.145/msg in India; service and utility messages inside the 24h window become chargeable **1 Oct 2026** | Secondary; no Meta pricing page fetched | Invoice-sharing unit economics are wrong. At 100 bills/day ≈ ₹435/mo against a ₹3.5–4.8k/yr subscription — material | **Before pricing is fixed** |
| A-011 | ESC/POS printing over WebUSB works on the thermal printers Indian shops actually use (TVS, Everycom, Rugtek) | **Untested.** Sources note WebUSB has thin error handling and poor graphics support | Receipt printing is the most common cause of POS abandonment. Fallback is a native helper app — a real project, not a patch | **On real hardware during M4** |
| A-015 | CGST Act s.36: a registered person must retain books and records for **72 months from the due date of the annual return** for that year — so roughly seven years from the end of the financial year — and longer while an appeal or investigation is live | Secondary only, nine sources with identical wording (taxreply, ConsultEase, AUBSP and others), searched 2026-09-11. **CBIC's own page (`taxinformation.cbic.gov.in/.../section36_v1.00.html`) again fails TLS verification — the same failure recorded for A-003.** Certificate verification was NOT disabled to read it | Drives the lapse ladder: a shop that stops paying must keep READ and EXPORT access to its own books, because withholding them could put the shopkeeper in breach of a retention duty they cannot discharge. If the period is wrong the design does not change — any multi-year duty implies the same thing — but a stated retention promise would be wrong | **Before any retention or deletion policy is published** |
| A-016 | A GST tax invoice for goods carries an HSN column (Rule 46) and is marked "Original for recipient" (Rule 48, triplicate); a non-registered shop issues a plain bill with no tax | Secondary only. **CBIC's rules pages fail TLS verification** (as for A-003) and were not read with verification disabled | The A4 bill (`apps/web/src/lib/bill.ts`) omits or mislabels a mandatory field. Cheap to correct — it is one template. **Changed 2026-09-29 at the shop's request: the HSN column is OFF by default** and printed only when `settings.showHsn` is on (Manage → Shop settings, "Print HSN codes on the bill"). If Rule 46 does require it for this shop, every bill printed meanwhile is short a mandatory field — the switch makes that one tick to fix, not a release | **CA sign-off before launch**, alongside A-003/A-004. The HSN default is the first question to put to them |
| A-017 | An issued GST tax invoice is corrected by cancelling it and issuing a fresh one (or by a credit/debit note under CGST s.34), never by editing it in place | General understanding of GST practice; **no primary source was read for this** | The edit-bill flow (`commitEdit`) is built as cancel-and-reissue with the original kept. If in-place correction were permitted nothing breaks — the append-only design is stricter than required. If cancellation is barred after a return is filed, bills from earlier months need a credit note instead; the UI already warns on those | **CA sign-off before launch**, alongside A-003/A-004 |
| A-018 | The GST collected on bills is money owed to the government, paid monthly or quarterly depending on the shop's filing scheme; GST paid on purchases may reduce it (input tax credit) for some shops and not others | General understanding; **no primary source read**. Deliberately NOT encoded: the Money plan asks the owner for a due day and whether to take off purchase GST (off by default, labelled "ask your accountant"), and the whole GST set-aside can be switched off | The Money screen's "GST to pay" pot and "safe to spend" hold are an *estimate* — too high for a shop that claims input credit and leaves the box unticked, too low for one that ticks it wrongly. Nothing is filed from these figures | **CA sign-off before launch**, alongside A-003/A-004 |
| ~~A-012~~ | **SUPERSEDED 2026-09-09.** Exposing the B2 application key in the `apps/web` client bundle "for the client-only prototype". **Invalidated in practice:** B2's CORS for a *private* bucket cannot carry browser uploads — browsers strip the `Authorization` header, and B2 refuses preflights that use an account token (see CORS docs, fetched 2026-09-09). The embedded-key design was replaced the same day by `apps/api`, a desktop upload/mirror server that holds the key server-side. See `HISTORY.md`. `GET /api/objects` (added 2026-09-09) lists the mirrored keys for operator visibility. **Follow-up 2026-09-10:** the client half of this was left behind — `lib/b2.ts` kept sending unauthenticated requests after sessions landed, so uploads 401'd and images silently failed to load. Fixed; see `HISTORY.md` | — | — |
| A-014 | WhatsApp **authentication** messages are the free first-1,000/month band (per business account; domestic India ≈ ₹0.115/message + 18% GST beyond), but require a Meta Business setup and auth-template approval | Secondary pricing analyses (wat.team, watease, blueticks), fetched 2026-09-10. No Meta pricing page fetched | We chose **email** for OTP (zero delivery cost on owned SMTP infra). WhatsApp OTP would change the tier maths — free 1k per business account, not per tenant | The day WhatsApp is shortlisted as a channel; record alongside the A-010 recheck |

## Not researched at all

These are known gaps, listed so they are not mistaken for settled:

- HSN digit-reporting requirements by turnover band (4/6/8 digits)
- Composition scheme handling
- Reverse-charge mechanism
- Credit/debit note rules and their numbering
- E-way bill mechanics beyond the ₹50,000 threshold
- State-specific Shops & Establishments requirements
- Whether GST 2.0 changed invoice *format* fields, as opposed to only rates

## A-013 — Glass costs frames on a budget Android

**Assumed:** `backdrop-filter` blur is expensive enough on a ₹6,000 Android that
it must be confined to chrome (ADR-009), and SVG displacement-map refraction is
more expensive again (RESEARCH/007).

**Basis:** general knowledge of compositor behaviour — a backdrop-filter forces
everything beneath it to be redrawn each frame — plus a published warning that
changing a refracted element's size "forces a full displacement map rebuild".

**Not measured.** No profile has ever been taken on a real target device, in this
repo or anywhere it cites. ADR-009 has been treated as settled since it was
written and never had a number behind it.

**Why it matters:** it is the single constraint shaping where glass may appear.
If it is wrong in either direction the design is wrong — too timid, or a till
that stutters mid-rush.

**Recheck:** on the first real budget Android the project can borrow. Measure
frames during a scroll of the item grid with (a) no glass, (b) blur-only chrome,
(c) refracted chrome.
