# 008 — Free email for OTP, and a cheap production server

**Question.** Sign-in codes now go by email. Is there a genuinely always-free way
to send them, and what is the cheapest server to run this on in production
without giving up the latency the product is built around?

## Sources

| Source | Fetched |
|---|---|
| [Brevo pricing](https://www.brevo.com/pricing/) (read in a browser, INR view) | 2026-09-10 |
| [Oracle Cloud Free Tier](https://www.oracle.com/cloud/free/) (read in a browser) | 2026-09-10 |
| Comparison round-ups (Mailtrap, EmailToolTester, Brevo blog) via search | 2026-09-10 |

Brevo's and Oracle's pages are JavaScript-rendered; `WebFetch` returns only a
title. Both were read through a real browser. **DigitalOcean's and Vultr's
pricing pages are interactive and did not yield figures to text extraction** —
the per-month numbers below for those two come from third-party round-ups, most
of which are published by competing hosts, so treat them as indicative and
confirm at signup.

## Findings — email

The transport is already a seam (`apps/api/src/email.ts`): host, port, user, pass
and from-address are environment variables driving nodemailer. **Changing provider
is an env change, not a code change.** That is worth protecting.

| Provider | Free allowance | Expires? | Notes |
|---|---|---|---|
| **Brevo** | **300/day ≈ 9,000/mo** | No — "Free forever, no credit card needed" | Quoted from their pricing page. Free tier stamps a *"Sent with Brevo"* footer on the email; removing it is a paid add-on (₹675/mo on Starter at the time of reading) |
| **Resend** (in use) | 3,000/mo ≈ 100/day | No | Already wired up for development |
| **Mailgun** | 100/day | No | |
| **Postmark** | 100/month | No | Too small for signups |
| **SendGrid** | 100/day for **60 days** | **Yes** | Trial, not a free tier. Not suitable |

**Volume reality check.** These codes are sent on signup and password reset — not
per bill. 300/day is thousands of new shops a month. Email volume is not the
constraint on this product; the 8 MB shop document is.

## Findings — hosting

**Oracle Cloud Always Free**, quoted from their page: Arm Ampere A1 with **12 GB
of memory**, as 1 or 2 VMs, allowanced at **1,500 OCPU-hours and 9,000 GB-hours
per month** — which is about **2 ARM cores and 12 GB RAM running continuously**,
at no cost. Oracle has Mumbai and Hyderabad regions.

Note this is **smaller than the 4 OCPU / 24 GB** the tier was widely known for;
it has been reduced.

Its known costs, which are not on the price list:
- ARM capacity in popular regions is frequently unavailable at create time
- No SLA and no support on a free account
- Free-tier resources may be reclaimed when idle

**Paid, in-India, indicative:** DigitalOcean Bangalore and Vultr Mumbai sit around
$4–6/month (≈₹350–550) for 1–2 GB. Both put the server inside India, which is what
keeps a till responsive; sub-25ms across the country is the usual claim.

**Hetzner is the cheapest per gigabyte and the wrong answer here.** It has no
Indian region, so every request crosses to Europe — roughly 120–150 ms before the
application does anything. The product's stated goal is the opposite.

## Decision

**Run production on a small paid VPS in Mumbai or Bangalore, with Postgres on the
same box.** ~₹500/month. `CLAUDE.md` already says a single Postgres box goes a
very long way, and B2 already holds the objects.

Oracle Always Free is genuinely good and is the right home for **staging**, or a
warm spare. It is the wrong place for the only copy of a shop's till: this
product's entire promise is that billing does not stop, and an account with no
SLA that reclaims idle resources is a poor foundation for that promise. ₹500/month
is not a saving worth that.

**Email: move to Brevo when Resend's 100/day becomes the binding limit**, and
budget for the paid tier only to remove the branding footer from a sign-in code.

## Confidence

**High** on Brevo's and Oracle's numbers — read from their own pages on the date
above. **Low** on the DigitalOcean/Vultr figures, which are second-hand from
sources that sell competing hosting.

## Open questions

- Is Always Free ARM actually creatable in Mumbai/Hyderabad today, or is it
  capacity-blocked as it often is elsewhere?
- **Is email the right channel at all?** `auth.ts` used to say "Phone is the login
  in this market". A kirana owner may not read email. SMS needs TRAI DLT
  registration and costs ~₹0.12–0.15; WhatsApp utility templates are ~₹0.145
  (A-010). Not researched here; it is a product question, not a cost one.
