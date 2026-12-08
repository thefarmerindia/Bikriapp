# ADR-014 — Email carries the sign-in code now; SMS comes later

**Context.** `auth.ts` originally said "Phone is the login in this market", and it
is not wrong: a kirana owner reaches for WhatsApp before an inbox. But SMS in
India needs TRAI DLT registration — sender IDs and templates approved before the
first message — and costs ~₹0.12–0.15 each; WhatsApp utility templates are ~₹0.145
(A-010). Email costs nothing and needs no regulator.

**Options.** (a) email now, SMS later; (b) block launch on DLT registration;
(c) both from day one.

**Choice.** (a). Email now, SMS added later beside it.

**Why.** DLT registration is a queue outside this project's control, and nothing
about the product should wait in it. Codes go on signup and password reset only —
not per bill — so a free tier covers real volume for a long time
(`RESEARCH/008`). `email.ts` is already a seam over the delivery mechanism, so a
second channel is a new `OtpChannel` case, not a rewrite.

**Cost if wrong.** Shopkeepers who do not use email cannot sign up, and that shows
as abandoned signups rather than as an error anybody reports. Watch the ratio of
codes requested to codes spent: a low ratio means the inbox is the wrong place,
and SMS moves up the list.
