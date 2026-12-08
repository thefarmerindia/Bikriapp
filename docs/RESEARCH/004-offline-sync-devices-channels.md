# 004 — Offline sync, counter hardware, and messaging

**Fetched: 2026-09-08.** Secondary sources. The hardware findings in particular need
validation against real devices before the POS screen is built.

## Question 1 — how should offline devices reconcile?

Two families in production use:

**Event-sourced queue.** Each terminal runs an isolated SQLite database in WAL mode,
commits locally in single-digit milliseconds, then streams immutable events upstream
once connected.

**CRDTs.** Conflict-free replicated data types guarantee eventual consistency without
a central arbiter, by never deleting or overwriting — only appending.

Common ground across every source: each terminal generates locally unique ids (UUIDs)
so writes never collide, and orders are written locally *first*.

**The decisive argument against CRDTs here:** they guarantee *convergence*, not
*correctness*. Two replicas can merge into a state that is conflict-free and
financially wrong, with nobody alerted. One source describes a central state machine
resolving conflicts deterministically by comparing monotonic timestamps — which is
closer to what money needs.

Our conflict surface is also smaller than the general case: invoices are immutable
once issued, and stock and khata are append-only sums where order does not matter.
Only non-financial master data needs a winner. → ADR-004, `SYNC_PROTOCOL.md`.

Recurring theme worth quoting for the roadmap: offline-first is described repeatedly
as *a hard requirement, not optional*, for point-of-sale.

## Question 2 — printing and scanning from a browser

**Barcode scanners** present as keyboard devices and need no integration at all. This
is why the POS screen is designed keyboard-first (`DESIGN_SYSTEM.md` §5).

**Thermal receipt printers** speak ESC/POS. From a PWA:

- **WebUSB** can drive an ESC/POS printer from a single HTML+JS page. It requires
  HTTPS and a user gesture. Reported weaknesses: thin error handling and poor
  graphics/logo support.
- **Android** additionally offers Bluetooth ESC/POS print services that appear in the
  system print menu.
- A PWA with a service worker can print driverless.
- Assets such as logos must be same-origin or CORS will fail.

**Implication:** WebUSB is viable and is the plan, but "thin error handling and poor
graphics support" is exactly where receipt printing goes wrong in the field. Golden-file
tests over the ESC/POS byte stream, and a fallback to the browser print dialog, are
both required. **This must be validated on real hardware before committing** —
printer support is the single most common cause of a POS being abandoned, and the
prototype's own review sources cite unresolved barcode-printing complaints.

## Question 3 — WhatsApp as the sharing channel

Sharing bills over WhatsApp is the distribution norm in this market.

- Billing moved from per-conversation to **per-delivered-template-message** on
  1 July 2025.
- India rates: **utility and authentication ≈ ₹0.145**, marketing ≈ ₹1.09 per message.
  India is described as roughly 75% below global rates.
- Non-template messages inside a 24-hour customer service window are free, with
  1,000 free service conversations per month per account.
- **From 1 October 2026, Meta charges for service and utility messages sent inside an
  open 24-hour window** — previously free.

**Implication:** an invoice share is a *utility* template at about ₹0.145. At 100
bills/day that is roughly ₹435/month per shop — material against a ₹3,500–4,800/year
subscription. So: WhatsApp sharing is metered per tenant, included only up to a cap,
and a free share-a-link fallback always exists. The October 2026 change lands during
our build window and must be rechecked before pricing is fixed.

## What I could not find

- No Meta primary pricing page was fetched; rates are secondary and change often.
- No test of WebUSB printing against the specific printers Indian shops actually use
  (TVS, Everycom, Rugtek are common — untested).
- No measurement of `backdrop-filter` cost on target hardware (A-008).
- Nothing on WhatsApp template approval latency or rejection rates.

## Sources

- https://www.manikarnikatechnologies.in/blog/building-offline-first-pos-systems
- https://medium.com/@alabeau/why-offline-first-architecture-is-no-longer-optional-for-pos-systems-15fd6edc133b
- https://appscale.blog/en/blog/local-first-architecture-crdts-sync-engines-offline-first-2026
- https://github.com/drffej/webusb.printer
- https://whizz-tech.com/support/printers/escpos-web-printing-without-drivers-test-page/
- https://aisensy.com/pricing
- https://blueticks.co/blog/whatsapp-business-api-pricing-2026
- https://myoperator.com/blog/whatsapp-business-api-pricing-india-2026

**Confidence: high on the sync argument** (it follows from the domain, not just the
sources). **Low on hardware** — untested. **Medium on WhatsApp rates**, with a known
pricing change due 1 October 2026.
