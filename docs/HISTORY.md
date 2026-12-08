# History — what was believed, and what turned out to be true

This file is the project's memory of its own errors. It is more valuable than the
record of successes.

## 2026-09-08 — "The project folder is empty"

**Believed.** The first `ls` of `~/Desktop/MyShop` reported no contents, and planning
began for a greenfield build.

**True.** The folder held a complete ~7,000-line single-store POS
(`pos-inventory-suite`). macOS TCC was denying directory reads, and the failure
surfaced as an empty listing rather than an error.

**Invalidated.** An initial plan that assumed a clean slate. The correction produced
ADR-001 and preserved the prototype as the product specification.

**Lesson.** A permission-denied read that returns empty rather than failing loudly is
indistinguishable from a true empty result. When a directory is unexpectedly empty,
verify with an explicit write-then-read probe before concluding anything.

## 2026-09-08 — Primary sources were not reachable

**Believed.** Regulatory facts could be verified against government sources.

**True.** CBIC (`taxinformation.cbic.gov.in`) failed TLS certificate verification;
no government source was successfully read. Every regulatory fact in
`docs/RESEARCH/002` is secondary.

**Invalidated.** Nothing yet — but the tax engine and invoice numbering must not be
written until A-002, A-003 and A-004 are confirmed against primary sources.

## 2026-09-09 — Direct browser-to-B2 uploads to a private bucket

**Believed.** An embedded B2 application key in the `apps/web` bundle (Assumption
A-012) would let product images and the logo upload straight from the browser to
the private `shopdb` bucket; the SDK would read them back into blob URLs.

**True.** It could not upload at all. The bucket is private and refuses a
`public-read` ACL, so browser requests needed CORS — but B2's CORS rules cannot
carry browser uploads to a private bucket: browsers deliberately strip the
`Authorization` header from cross-origin requests, and Backblaze denies preflights
that present an account authorization token (B2 CORS docs, fetched 2026-09-09).
Additionally, the AWS SDK (both 3.540 and 3.1127) serialises `PutBucketCors` with
an empty body against B2, so the S3-style CORS rule could not even be set from this
machine.

**Invalidated.** The client-only design. Replaced the same day: `apps/api`, a
desktop upload/mirror server that owns the B2 key, accepts the POST over plain
HTTP, writes the local cache and mirrors to B2 (source of truth); reads fall back
to B2 on cache miss. A-012 is superseded.

**Lesson.** "Private bucket + browser uploads" is not a minor CORS gymnastics
problem — it is a design the provider explicitly does not support. The platform
already planned server-signed uploads; the prototype should have used them from
the start instead of inventing a reason the key had to ship in the JS.

## 2026-09-09 — The invoice CHECK constraint was wrong for inclusive pricing

**Believed.** `total = subtotal − discount + tax + round_off` was a universal
invariant, and was written into `DATA_MODEL.md` as a database `CHECK`.

**True.** It only holds for tax-EXCLUSIVE pricing. With inclusive pricing the
subtotal already contains the tax, so the form double-counts it. Found while
implementing `computeInvoice` in `packages/domain` — the identity would not close.

**Invalidated.** The constraint is now `total = taxable + tax + round_off`, which
holds in both modes, and `invoices` gains an explicit `taxable_paise` column.

**Lesson.** The invariant was written before the inclusive/exclusive decision
(ADR-011) and never revisited when the mode became switchable. A constraint carried
forward from an earlier model is not evidence, and writing the code is what tested it.

## 2026-09-09 — CGST and SGST are not exactly equal across an invoice

**Believed.** A test asserted `invoice.cgst === invoice.sgst` for an intra-state bill.

**True.** They differed by 3 paise on a five-line bill. Tax is rounded once per line
and the odd paise goes to CGST, so the skew accumulates with the line count. This is
inherent to per-line rounding, not a defect: the invariant that matters,
`cgst + sgst === tax`, holds exactly.

**Invalidated.** Nothing shipped — the wrong assertion was mine. The bound
`|cgst − sgst| ≤ line_count` is now asserted instead, and the behaviour is documented
so no one later "fixes" it by rounding the invoice total instead of its lines.

## 2026-09-09 — The JWT secret was never loaded, and was public anyway

**Believed.** `server/.env` supplied a `JWT_SECRET`, and the hardcoded fallback in
`authMiddleware.js` was a latent risk that would only matter if that file went missing.

**True.** Both of the prototype's `dotenv.config()` calls pointed at the **root**
`.env`, which has no `JWT_SECRET`. `server/.env` had never been read. So every token
the prototype ever issued was signed with the constant published in its own source.
This surfaced only because removing the fallback turned a silent default into a
startup crash.

Worse, after fixing the loading, the old tokens still validated — because the
`JWT_SECRET` in `server/.env` is character-for-character that same published constant.

**Invalidated.** "The fallback is a latent risk." It was live. Both files now load
the root `.env` then `server/.env` with override, and the secret has been rotated.

**Lesson.** A silent fallback hides the failure it exists to survive. The guard that
crashes on missing config is what found this; it had been broken for the life of the
project without a single symptom. Also: `nodemon` watches `.js`, not `.env`, so a
rotated secret needs a real restart — the first rotation appeared to do nothing.

## 2026-09-09 — PIN sign-in could log you in as somebody else

**Believed.** PIN login authenticated a user.

**True.** PINs are not unique and every user created without one is given `'0000'`.
The lookup took the **first** match, so a shared PIN signed you in as an arbitrary
user — silently, and possibly with more privilege than your own account.

**Invalidated.** Nothing shipped. An ambiguous PIN is now refused rather than
guessed, duplicate PINs are rejected at creation and update, and sign-in is throttled
to 10 attempts per five minutes — a 4-digit PIN is only 10,000 combinations.

## 2026-09-09 — The margin column ignored tax, and hid a loss

**Believed.** Item margin was `(retail − cost) / retail`, and the demo catalogue's
prices were sensible.

**True.** `retail` is tax-INCLUSIVE, so comparing it against cost overstates margin by
the whole GST amount. Surf Excel displayed a healthy 21.8% while its wholesale price
of ₹195 yielded taxable revenue of ₹165.25 against a cost of ₹168 — a loss on every
unit. The P&L, which correctly excludes tax from revenue, reported gross profit of
₹6.91 on ₹1,334.91 of sales. The two screens disagreed and the P&L was right.

**Invalidated.** Any read of the inventory margin column before this. Margin is now
computed from the taxable value via `computeTax`, below-cost items render in the
danger colour, and the demo costs are set so retail and wholesale are both profitable.

**Lesson.** Two screens computing the same quantity by different routes is how you
find out which one is wrong — but only if you look at both. The bug was invisible
until a real sale put revenue and margin side by side.

## 2026-09-09 — RLS was doing nothing, because the connection was a superuser

**Believed.** Tenant isolation was correct but unverified: the schema enabled RLS,
`FORCE`d it, and every policy carried both `USING` and `WITH CHECK`. The only doubt
recorded was whether the untested audit itself worked.

**True.** On its first ever run the audit failed every behavioural check. Org A read,
inserted into, updated and deleted org B's rows. The schema was **completely
correct** — `relrowsecurity` and `relforcerowsecurity` both true, policies present
with both clauses. The connection was the problem: it was the database owner, who
on a Homebrew install is a **superuser**, and a superuser bypasses RLS entirely.
`FORCE` covers the table owner; it does not cover a superuser or `BYPASSRLS`.

**Invalidated.** "The schema is right, so isolation holds." Isolation is a property
of the schema *and the connecting role*, and the role is the half nobody looks at.
Connecting as the owner is the default on a laptop and on a small VPS, so this is
how the design ships broken without a symptom.

**Fixed.** `migrations/0002_app_role.sql` creates `myshop_app`
(NOSUPERUSER NOBYPASSRLS, not the table owner) with DML only — it cannot drop its
own policies. The audit now checks the connecting role **first and fatally**,
because five confusing behavioural failures sent me looking for a bug in policies
that were fine.

**Lesson.** The audit earned its keep on the first run, and the most valuable thing
it did was disprove an assumption nobody had thought to question. An untested test
is worthless; this one was worth more than the code it tested.

## 2026-09-09 — An unscoped query crashed instead of returning nothing

**Believed.** With `app.org_id` unset, `current_setting('app.org_id', true)` returns
NULL, `org_id = NULL` is never true, and an unscoped session therefore sees zero
rows. Fails closed.

**True.** Once `set_config` has run in a session, a later read with the setting
unset returns the **empty string**, not NULL — and `''::uuid` raises
`invalid input syntax for type uuid`. The policy crashed the query.

That is still fail-closed, but as a 500 rather than an empty list, and it buries a
genuine caller bug under a database error.

**Fixed.** `NULLIF(current_setting('app.org_id', true), '')::uuid`, so "never set"
and "set then cleared" both become NULL and the session quietly sees nothing.

**Lesson.** "Returns NULL when unset" was true of a *fresh* session and false of a
*used* one. The audit only caught it because it ran the unscoped check after the
scoped ones — order in a test suite is not always incidental.

## 2026-09-09 — A safety guard that crashed the whole app

**Believed.** Throwing from `transferStock` would refuse a cross-GSTIN move, and the
caller's `try/catch` would show the reason.

**True.** The call sat inside a React state updater —
`setState((s) => transferStock(s, a))` — so the throw happened during the update
phase, where React re-throws it past the caller. The `try/catch` never saw it and
the entire app went to a white screen. The guard worked, in the sense that no stock
moved; it just took the application down with it.

Before that it failed the other way: the error was caught into state that only
rendered inside a panel which was closed, so a refused transfer did nothing at all
and said nothing. Silent refusal, then a crash.

**Invalidated.** "Validation belongs in the reducer." A rule the caller must react
to has to be answerable *without* mutating. `whyTransferBlocked(state, args)`
returns the reason or null; `transfer()` asks it first and returns the reason
rather than throwing.

**Lesson.** A safety check that crashes the app is worse than no check, and a
silent one is nearly as bad. Both only surfaced because the guard was actually
exercised — the happy path had been tested and passed.

## 2026-09-09 — RLS made signing in impossible

**Believed.** Every tenant table behind `org_id = current_setting('app.org_id')`
was a uniform, complete design.

**True.** Login could never work. To know which org a user belongs to you must read
`memberships`; to read `memberships` the policy needs `app.org_id`; to set that you
must already know the org. The first real login returned 403 — "not attached to any
shop" — with the membership row sitting right there.

**Invalidated.** "Uniform policies on every tenant table." One table is genuinely
different: `memberships` is the table you consult *to establish* tenancy, so it
cannot depend on tenancy already being established.

**Fixed.** A second session variable, `app.user_id`. The policy on `memberships`
alone reads `org_id = app.org_id OR user_id = app.user_id` — a caller who has
proven who they are may always read their own membership rows. `WITH CHECK` stays
strictly org-scoped: reading your own membership is one thing, writing yourself one
in somebody else's shop is quite another.

The alternative, a denormalised global user→org table, would have to be kept in
step with `memberships` forever. One predicate cannot drift.

**Lesson.** Bootstrapping is where uniform security models break. Ask what the
system must read *before* it knows who is asking — and note that this only
surfaced on the first end-to-end login, not from reading the schema.

## 2026-09-09 — Real accounts made three prototype assumptions wrong at once

**Believed.** Adding sign-in was a screen in front of an app that already worked.

**True.** Three things the single-user prototype could assume stopped being true the
moment two owners could exist, and all three only surfaced by signing in as a
second one:

1. **One global storage key.** `myshop.v3` held the shop's data. Owner A signs out,
   owner B signs in on the same browser, and B sees A's items, customers and
   takings. Now keyed `myshop.<orgId>` — a leak made impossible rather than
   unlikely.
2. **Permissions from the local staff list.** A new shop has no local staff, so
   `can()` returned false for everything and the owner was locked out of their own
   billing screen — the tab bar showed Inventory and Manage and nothing else.
   Permissions now come from the session, which is where identity lives.
3. **Demo data in a real account.** A brand-new shop was seeded with twelve
   invented items, three fictional customers, and somebody else's shop name in the
   header. A real owner's first act would have been to delete it all.

**Invalidated.** "Auth is a screen on the front." It is a change to who the data
belongs to, and every assumption that quietly meant "there is only one shop" has to
be found and fixed.

**Lesson.** The bugs were not in the new code. They were in old code whose
assumptions had just been invalidated — and none of them would have shown up
testing as a single user.

## 2026-09-09 — Moving data to the cloud, and three ways it ate the data

Putting the shop in the owner's cloud folder went wrong three times in a row, each
worse than the last, and each caught only by wiping the cache and reloading:

1. **CORS allowed GET, POST, OPTIONS — not PUT.** The preflight returned 204 and
   the browser then declined to send the request. The server log said it exactly:
   `OPTIONS /api/state -> 204` with no PUT after it.
2. **The envelope did not match.** The server returned the document raw; the client
   read `res.state`, got `undefined`, concluded the shop was empty — and saved that
   emptiness over twelve items. A read bug that destroyed data on the next write.
3. **The client trusted the document.** A stray `{"hello":"world"}` from a `curl`
   test was adopted as state and crashed the app on `settings.defaultPriceMode`,
   with no way back in.

**Fixed.** One envelope, always `{state: … | null}`. `isAppState()` validates the
document before adoption. And the rule that matters: **writing is disabled until a
read has succeeded** — a failed load must never let a cache overwrite the record.

The first fix for (3) created a deadlock: refusing to write over an invalid
document meant it could never be replaced. So the rule is directional — garbage may
be replaced by a shop, a shop is never replaced by garbage.

**Lesson.** "Save to the cloud" is mostly a set of failure questions, not a
transport. Every one of these was invisible while the cache still had the data; the
test that found them all was deleting local storage and reloading.

## 2026-09-10 — The staff list that could not authenticate anyone

`Manage → Staff` edited an array in the browser, and beside each person sat a
**"Switch to"** button that made you them. No password, no check. It was built as
a way to preview what a role can reach, and it was honest about that in its own
caption — but it was also the only thing between an employee and the owner's
margin, cost price and P&L screens.

Replacing it with real server accounts turned up four defects, none cosmetic:

**1. The session's store restriction was never applied.** `useApp` hardcoded
`storeIds: null` — "every store". So a cashier pinned to one branch was offered
all of them in the switcher. The cause sat one file away: `App.tsx` built the
identity by hand-copying five fields out of the caller, and `storeIds` was not
among them. **A field the server sends and the client drops is not a smaller
type. It is a silent grant.** The identity type now mirrors the server's `Caller`
and the whole object is passed through.

**2. `resolveSession` read one membership row.** Access to several stores is
several rows, so it pinned people to whichever store sorted first. It now unions
every live row: a NULL `store_id` beats any list, permissions are a union, and
the role shown is the highest held.

**3. Append-only membership history was impossible.** `UNIQUE (org_id, store_id,
user_id)` has no `revoked_at` predicate, so a revoked row keeps its slot and
re-granting the same store to the same person collided. Found by promoting a
cashier to manager and getting a 500. Migration 0003 replaces it with partial
unique indexes over live rows — **two of them**, because `store_id` is NULL for
"every store" and NULL is never equal to NULL, so the first index does not
constrain that case at all.

**4. Removing impersonation froze the audit trail.** Invoices took `staffId` from
a `currentStaffId` in app state that *only that button* ever changed. Delete the
button and every bill in every shop would have been attributed to the same
imaginary seeded person, silently and forever. Bills now record the session's
user.

**Lesson.** (1) and (4) are the same mistake pointing in opposite directions: a
value that flows between two layers, where one layer quietly supplies a default
when the other stops sending it. `null` meaning "everything" and a seed id
meaning "somebody" are both defaults that fail open. The fix in both cases was to
make the real source the only source.

Verified against the running server: OWNER cannot be granted, a manager cannot
demote or switch off the owner, nobody can edit their own access, and a
cross-tenant PATCH is refused by RLS with the target untouched. Switching someone
off ends their live session on the next request, because `resolveSession` re-reads
memberships every time — which is exactly why sessions are opaque tokens and not
JWTs.

## 2026-09-10 — The gate that skipped itself

`tools/rls-audit.ts` read `DATABASE_URL` from the process environment and nowhere
else. It ran for whoever happened to have it exported, and printed a tidy
"DATABASE_URL is not set" for everyone else — in a new terminal, in a fresh
clone, in CI.

The single check standing between one shop's books and another's was therefore
**skipped by default**, and its failure mode was a polite message rather than a
red line. It now reads the repo-root `.env` with the same precedence the API
uses, and it runs on every push (`.github/workflows/ci.yml`) as `myshop_app` —
never as the owner, which would make it pass against a completely unprotected
database.

`DATABASE_URL` was also in no file on disk at all: the running API had it only
because it was exported into the shell that started it, so the server would not
have survived a restart in a new terminal.

**Lesson.** A test that cannot run is worse than no test, because the absence
reads as a pass. Ask what a check does when its input is missing — if the answer
is "nothing, quietly", it is not a gate.

## 2026-09-10 — Two ways the shop could lose, both measured

Auditing the isolation claim before trusting it with anyone's data found the
boundary between shops intact — no route lets one owner reach another, and there
is now a script that proves it (`tools/tenant-audit.ts`, 45 checks). The damage
was inside a single shop.

**1. Passwords could be guessed as fast as the network allowed.** Measured against
a real account: **25 wrong passwords in 1.3 seconds**, with the correct password
still accepted afterwards. Phone numbers are the usernames here and are not
secret, so an attacker starts with half the credential already. Fixed in
ADR-015: five free attempts, then an escalating lock that always expires.

**2. A sale disappeared with both devices reporting success.** Two devices read
the same shop; one recorded a sale on the counter, the other recorded a different
sale from a phone moments later; the second write erased the first. Nothing
errored. Fixed in ADR-014: a save must now say which revision it replaces, and a
stale one is refused with the winning document attached.

**The audit was wrong before the code was.** Its first version asserted that a
listing request naming another org's prefix returned *nothing*, and reported a
leak. The endpoint ignores the query parameter entirely and lists the caller's own
folder — the correct answer was "one object, and it is B's own". A test that
asserts the wrong property manufactures bugs as convincingly as it finds them; the
assertion that matters is not "B sees nothing" but "nothing B sees belongs to A".

**Two scripts only ran for whoever had DATABASE_URL exported.** Both the migration
runner and the RLS audit read it straight from the environment, so a new terminal
got "DATABASE_URL is not set" — and the one gate that proves tenants are isolated
was skipped rather than failed. Both now read the repo `.env`. The migration
runner also connects as the owner rather than as the app role, which cannot
`ALTER TABLE` by design.

**Lesson.** The isolation story was correct and the failures were all one step
inboard of it: guessing at the door, clobbering at the desk, and gates that
quietly did not run.

## 2026-09-10 — Production sweep: the one-file shop has a measured ceiling

Testing for production rather than for correctness found one blocker, one silent
build failure, and two small unbounded things.

**The whole-document model does not survive a shop's first year.** Measured
against the live server, a 3-line invoice is ~1.1 KB of JSON, and the shop is one
file:

| invoices | document | save time |
|---:|---:|---:|
| 500 | 0.4 MB | 3.8s |
| 3,000 | 2.4 MB | 6.6s |
| 6,500 | 5.1 MB | 9.4s |
| ~7,300 | 8.0 MB | refused |

A shop writing 30 bills a day reaches the ceiling in about **eight months**, and
finds saving sluggish within weeks. Raising the cap makes it worse, not better: it
buys months at the price of minute-long saves. The real fix is to stop sending the
whole shop on every edit — `packages/sync`, TASKS 20.

What was done instead, deliberately: the size now travels with every response, the
app warns from 60% (about three months of notice), and the refusal at the wall is
explicit that nothing is lost and the device still holds everything. The failure
this prevents is the dangerous one — billing carries on from the cache while the
cloud copy quietly stops advancing.

**`pnpm --filter @myshop/api build` emitted nothing and exited 0.** The tsconfig
it used sets `noEmit` for typechecking, so the build printed nothing, wrote
nothing, and reported success — while `start` runs `node dist/index.js`. Every
deploy would have failed on a missing file, with a green build behind it. Split
into `tsconfig.build.json`; the compiled server now boots and passes the full
tenant audit.

**Nothing bounded the length of any input.** A signup with a 100,000-character
shop name was accepted and stored. Now capped. (scrypt turned out not to care
about password length at all — 2 MB hashes as fast as 8 bytes, measured — so that
part was storage hygiene, not a CPU denial of service.)

**Dead sessions were never removed.** A row per sign-in, forever. Pruned daily,
after a week of grace so "signed out on <date>" stays answerable.

**Checked and found sound:** SQL injection through the login path, path traversal
on the object routes, malformed and wrongly-typed JSON, auth on every non-public
route, session expiry, and membership revocation taking effect on the next request
rather than in thirty days.

## 2026-09-10 — A menu behind the page, and a box inside a box

Two defects on the billing screen, both from a style doing something at a
distance.

**The store switcher opened behind the search bar.** Its menu had `z-index: 40`
and that was not the problem: `backdrop-filter` on the top bar makes the header a
**stacking context**, so the menu's z-index only ranked it *inside* the header.
The header itself was `position: static` with `z-index: auto`, painted in flow
order, and every sibling after it drew on top. Fixed by lifting the header —
`position: relative; z-index: 30` — which lifts everything it contains.

The lesson is about `backdrop-filter`, not about z-index: ADR-009 put glass on
chrome, and chrome is exactly where floating menus live. Any glass surface that
contains a popover has to be lifted deliberately.

**The search field grew a second rectangle as soon as you typed.** The bar is a
styled container wrapping a borderless `<input>`, so the global `:focus-visible`
ring drew its own rounded box *inside* the bar. It read as the field shrinking.

The container also carried a permanent 2px brand border, so it looked focused
when it was not and had no way to look focused when it was. Now the container is
quiet at rest, lights up on `:focus-within`, and the inner ring is suppressed —
focus moved outward to the edge people actually see.

**And a repeat of an old mistake:** the first measurement of the new focus state
said the border colour never changed. It does; `border-color` is transitioned and
the computed value was read on the same frame as `focus()`. Exactly the error made
against the focus ring earlier in this project. **Never read a computed style in
the same frame as the state change that drives it.**

## 2026-09-10 — A green theme briefly painted losses green

Recolouring the app to a single green family had one consequence nobody would
notice by reading the diff: the diverging profit/loss bars on the dashboard were
drawn in `--series-2` and `--series-3`. Those are *categorical* tokens, and when
the categorical palette turned green, `--series-2` became green — so a store
running at a loss was drawn in the healthy colour, and the profitable one in
teal. The numbers beside them were right the whole time; only the encoding lied.

**What is true:** polarity is status, not identity. Profit and loss now take
`--ok` and `--danger`, which are deliberately excluded from the theme.

The general rule, which the dataviz guidance states and this change ignored until
it was seen on screen: **status colours are reserved and never reused as a series
colour.** A theme may take every hue in the interface except the ones that carry
meaning.

Caught by looking at the rendered dashboard, not by any check — contrast passed,
types passed, tests passed. A colour can be perfectly legible and still be wrong.

## 2026-09-10 — Uploads broke the day accounts landed, and nobody noticed for a day

Picking a product image answered `{"error":"Sign in first."}` while signed in.

`lib/b2.ts` built its own `fetch` and sent no `Authorization` header. It said so,
in its own header comment:

> ASSUMPTION: the API is single-user and unauthenticated (desktop service).

That was true when it was written and stopped being true when sessions landed:
`/api/upload` and `/api/objects/*` became tenant-scoped, deriving the storage
prefix from the session. The file was never revisited, so every upload 401'd.

**The quieter half is worse.** The same missing header was on the image *read*
path, where a 401 was swallowed by `if (!res.ok) return null` — so product photos
and the shop logo simply did not appear. No error, no console line, just rows
without pictures. A failure that reports nothing outlives one that shouts.

**What is true now:** both calls carry the bearer token, a failed read is logged
with its status, and the upload error surfaces the server's sentence instead of
the raw JSON a shop was being shown.

**Lesson.** A comment recording an assumption is only useful if something forces
it to be re-read when the assumption changes. This one named the exact condition
that would invalidate it — "the platform API replaces this endpoint behind
sessions" — and that is precisely what happened, in this repo, a day earlier.
Superseding an assumption means grepping for every place that relied on it.

## 2026-09-10 — The first full audit: the code was right where it claimed, and silent to the ceiling

A security-and-production audit of the whole codebase replaced most of the previous
day's "checked and found sound" claims with measured truth. Three things this
project believed about itself were wrong, and each was invisible until looked at
from the deployment side.

**1. "The server recomputes every amount" was a rule the API did not implement.**
The API stores the client's whole `state.json` verbatim; the only check is
`typeof body === 'object'`. The domain engine is correct, the client uses it
correctly, but there is no server-side validation anywhere — a hostile client can
persist ledgers where `total ≠ taxable + tax + roundOff`. The rule was written in
CLAUDE.md, coded into the domain package, tested there — and the boundary it was
written for does not exist yet. This is audit C-3, TASK 43.

**2. The deposit boundary relied on localStorage, and the download endpoint could
inject script into that origin.** The bearer token lives in `localStorage`
(readable by any same-origin script), and any tenant can upload an SVG (or
mismatched bytes under an image extension) that the API happily serves from its
own origin with no `nosniff` and no CSP — the two missing headers that make the
first point dangerous. Stored XSS here is *account takeover*, and the pieces were
never looked at together because they live in three files on two sides of the
trust boundary.

**3. "Checked and found sound" included a shutdown path that does not exist.**
The production sweep praised session expiry, traversal, and SQL injection — all
genuinely sound — but the server has no SIGTERM handler, no Dockerfile, and
cannot be deployed at all. An audit against a transport the project does not yet
run (containers, reverse proxy, supervisor) looks like failure; it is actually
the gap between "runs on a dev machine" and "runs in production."

**Four findings that were wrong or unimportant once looked at honestly:**
- `sessions` and `orgs` have no RLS — but the connection for any query that
  reaches them unset of `app.org_id` already fails closed to nothing, and both were
  deliberately global so login could bootstrap (HISTORY "RLS made signing in
  impossible"). Defence-in-depth, not a boundary breach. TASK 58.
- The audit log table exists but nothing writes to it. Worse than absent — a table
  that exists and is never written reads as a working audit trail.
- CORS `*` matters even though tokens are header-borne: the API binds all
  interfaces, so any web page on the owner's LAN can script own the login endpoint.
- `scrypt` timing leaks whether a phone is registered — the response is the same,
  the latency is not.

**What remained true after the audit:** tenant isolation (RLS, both audits), money
as bigint paise, opaque sessions, permission re-reads per request, no secret
fallbacks, parameterised SQL everywhere. The boundary between tenants is the most
expensive and best-tested part of this system, and the audit found no way across
it. The holes are where the trust boundary meets the *operator* — deploy, backups,
observability — and where the client sends money-numbers into a server that has
no opinion about them yet.

Full report: `docs/AUDIT-2026-09-10.md`. Tasks: `TASKS.md` §P0.6 (26 items).

## 2026-09-10 — Phone was assumed to be the login; email was never even asked

**Believed.** The login key was the Indian mobile number — normalised, unique,
"the login in this market". The OTP work began as phone-verification.

**True, when checked.** There is no free production SMS-OTP for Indian numbers
(DLT registration + per-message pricing everywhere). Email verification is free
(end-to-end SMTP on infra already owned; dev mailbox catches everything). The
operator chose email over the phone: **account identity is now the email
address**, normalised to lowercase, and sign-in is password *or* a 6-digit
email one-time code.

**What fell away.** The phone-normalisation branch (`normalisePhone`, the
6-9 prefix rule) is gone from the auth path; `users.phone` became
`users.email` in migration 0007. **Customer phone stays in the data model** —
a khata party's phone is a fact about a customer, unrelated to login, and is
untouched.

**Recorded for the day we need the other channel:** Meta's WhatsApp
authentication category is the free first-1,000 messages/month band (per
business account, domestic India ≈ ₹0.115/message + 18% GST beyond), but it
needs a Meta Business setup and auth-template approval; it waits behind the
OTP channel seam (`apps/api/src/email.ts`). Sources (secondary, fetched
2026-09-10): wat.team / watease / blueticks pricing analyses. Not a tax or
regulatory fact, so no RESEARCH entry; logged here and in ASSUMPTIONS.md.

## 2026-09-10 — Image upload was broken everywhere except the dev server

Uploading a shop logo in production returned nginx's `405 Not Allowed`. Not the
API's error — nginx's, which is the clue.

`lib/b2.ts` built its requests against a relative `const API = '/api'`, while
`lib/api.ts` used `VITE_API_URL`. Two different ideas of where the API is, in the
same client.

A relative path resolves against whichever host serves the page. In development
that is the Vite dev server, which proxies `/api` to the API, so it worked
perfectly. In production it resolved to `app.bikriapp.com/api/upload` — nginx
serving static files, which answers a POST with 405.

**So this was broken from the moment it left the dev server, and only there.** No
test could have caught it, because the dev proxy is exactly what made it work.

**What is true now:** `api.ts` exports `API_BASE` and `b2.ts` imports it. One
definition of where the API lives.

**Lesson.** A dev-server proxy is a convenience that quietly rewrites URLs. Any
path that relies on it is untested against production by construction. The second
place that resolved an API URL was the bug — not the value it used.

---

## The sales export wrote paise and called them money (2026-09-11)

The month export in `Sales.tsx` wrote every amount as `BigInt(...).toString()` —
raw paise. A bill of ₹123.45 arrived in the file as `12345`.

Nothing in the app was wrong. The number was exactly right in the unit the whole
system uses, and CLAUDE.md's first hard rule is that money is an integer count of
paise. The export simply never converted at the boundary, and a CSV has no unit:
Excel reads `12345` as twelve thousand rupees, so every total anyone built on a
downloaded file was a hundredfold out. Silently — the file opens, the columns
line up, the sums add.

**What is true now:** `lib/salesExport.ts` has one `rupees()` function, tested,
and every money column goes through it. No symbol and no thousands separator,
because either one makes the cell text and text does not add up. Negative P&L
stays a plain `-123.45` for the same reason.

**Lesson.** The paise rule holds *inside* the system. A file is outside it. Every
boundary that leaves this codebase — an export, a printed bill, an API response —
converts, and the unit belongs in the column heading where the reader can see it.

## `Date.now()` is not an id when the work is bulk (2026-09-11)

`blankItem()` in `Manage.tsx` mints `i-${Date.now()}`. For a person typing one
item at a time that is unique enough.

The catalogue import creates several hundred items inside a single millisecond,
so every one of them would have had the same id and `upsertItem`'s
`items.some(i => i.id === item.id)` would have collapsed the whole file into one
row. Caught while writing the import, not by a test — there was no test that
could fail, because nothing had ever created two items in one tick before.

**What is true now:** the import mints `i-${crypto.randomUUID()}` and a test
asserts every created row gets its own id. The single-add path still uses
`Date.now()`; it is not wrong there, but it is the same shape of assumption.

**Lesson.** A uniqueness assumption is really an assumption about *rate*. It
survives until a feature arrives that does the same thing in a loop.

---

## A deploy without one environment variable took sign-in down (2026-09-11)

`api.ts` resolves the API like this:

```ts
export const API_BASE = import.meta.env['VITE_API_URL'] ?? 'http://localhost:5070';
```

The deploy runbook says to build with `VITE_API_URL=https://api.bikriapp.com`.
I rebuilt the web app on the server without it, so the fallback won, and the
production bundle asked every visitor's browser for `http://localhost:5070`.
Live sign-in answered **"Cannot reach the server. Is the API running on port
5070?"** until it was rebuilt.

Nothing else showed it. The API was up and healthy, `curl` against
`/api/auth/login` returned a correct 401, CORS was right, the page loaded, the
bundle loaded, and there were no console errors — because the request never left
for a host that could answer. The only way to see it was to submit the form.

**What is true now:** `apps/web/.env.production` is committed, with a `.gitignore`
exception, and Vite loads it for every production build. The value is not a
secret — it is baked into a bundle any visitor can read — and leaving it to be
remembered on a command line is what broke. The runbook's prefix still works and
is now redundant.

**Lesson, and it is the second time this exact shape has appeared** (see the
`lib/b2.ts` relative-`/api` entry above): a default that is correct in
development is a production failure waiting for someone to forget a flag. The
fallback should have been a startup error, not `localhost`. Config that differs
between environments belongs in a file that travels with the code, not in the
muscle memory of whoever runs the deploy.

---

## Development and production shared one B2 bucket (2026-09-11)

Both `.env` files said `B2_BUCKET=shopdb`. A shop's entire document — catalogue,
khata, stock ledger, every invoice — lives at one key, `orgs/<orgId>/state.json`.

So a laptop running the dev API, signed into a local account whose org id also
existed in production, would have overwritten a real shop's whole history on the
next autosave. No error, no warning, nothing in a log: the write is perfectly
valid. The local database is the only thing that decides which key gets written,
and it had ten orgs in it.

Nothing was lost. Production has exactly one org and none of the ten local ids
matched it. That is a UUID collision not happening, which is not the same as a
boundary.

**What is true now:** there is a `shopdb-dev` bucket, the local `.env` points at
it, and the ten local orgs' objects were copied across so dev kept its data. The
API refuses to start when `NODE_ENV` is not `production` and the bucket name does
not end in `-dev`, and it prints the bucket at boot.

**Lesson.** "Don't point dev at production" is not a rule until something checks
it. This one had been true and unenforced for three days, and the only reason it
cost nothing is that the account was new enough to have a single tenant. On the
day there are a hundred shops, the same mistake is a hundred times as likely to
land on one.

---

## The local cache was never a cache (2026-09-11)

`loadState` ended like this:

```ts
if (version === 8) return migrateV8(parsed as AppStateV8);
if (version !== 8) return newOrgState(shopName);
return parsed as AppState;          // unreachable
```

A current-version document — version 9, which is what every shop had — fell
through to `newOrgState`. So loading a shop from localStorage returned a **blank
shop**, every time, and the last line had never once executed.

Found while adding the v10 migration, by writing a test that saved a document
and loaded it back. That test had never existed; the migration tests all started
from an OLD version, which took the branch above and worked correctly.

What it cost: online, nothing visible — the cloud reconcile replaced the blank
shop a moment later, which is why nobody noticed. Offline, it was the whole
shop. The write-through cache that exists so a till keeps billing without
internet returned an empty catalogue, and the offline-first promise in STATE.md
had been false since the cache was written.

**What is true now:** one function, `adoptDocument`, migrates any stored
document to the current shape, and both the local cache and the cloud copy come
through it. The cloud path used to skip migration entirely — `setState(doc)` on
whatever B2 returned — so that was a second latent version of the same bug.
`migrate-v9.test.ts` now saves a document and loads it back.

**Lesson.** Every migration test started from an old version, so the chain was
tested end to end except for its most common input: today's. A test suite that
only exercises the interesting path leaves the boring one — the one that runs
every single time — completely unguarded.

## Balances became stored numbers, and a property test became the reason to trust them (2026-09-11)

`stockOf` summed every stock movement the shop had ever made; `balanceOf` summed
every khata entry. Correct, and the reason the numbers have always been right —
but O(history), and history is leaving the document.

The risk in materialising them is obvious: two representations of the same fact
drift, and a drifting stock count is worse than a slow one, because it is
silent. So the arithmetic was not deleted. `replayBalances` still computes the
old way, `balanceDrift` says where two answers differ, and a fuzzer runs 120
random operations across eight seeds, checking after **every step** that the
stored balances equal the replayed ones.

The net was then tested by breaking the code on purpose: `adjustStock` was
edited to append to the ledger and skip the balance — the exact mistake a future
call site could make — and every seed failed, naming the step. Restored after.

Two things fell out of building it. `deleteItem` is the only operation that
shrinks a ledger, so it is the only one whose balance cannot be folded forward;
it needs `forgetItem`. And `adoptDocument` now heals: if the stored balances
disagree with the ledger it carries, the ledger wins and the document is
repaired on the way in. That covers a tab left open on an older build during a
deploy, which would otherwise append without knowing balances exist.

**Lesson.** Derived data is safe to store exactly as long as the derivation
stays executable and something keeps executing it. Keep the slow version, and
make the test the reason you are allowed to use the fast one.

---

## Udhar was "not there" — it was there, and it could not work (2026-09-11)

A shopkeeper reported there was no udhar/khata option at payment. There was: a
button labelled **Credit**, beside **Card**, which read as a credit card.

And it did not work. The sheet opens with the whole bill pre-filled as cash,
and tapping any other method filled in the whole bill a second time on top of
it — so the sheet said "₹309 more than the bill" and Complete stayed disabled.
**UPI and Card had the same bug.** Any shop that took a payment other than cash
had to find the pre-filled cash field and clear it by hand first.

Credit also needed a customer, and the sheet's only advice was "pick one on
the billing screen first" — a dead end, since there was no way to do that
without abandoning the payment.

**What is true now:** the pre-filled cash is treated as a guess. Until the
person changes something, tapping another method moves the whole bill to it;
once a split is under way, a new method takes only what is left. The button
says **Udhar** (the stored value is still `CREDIT`, as in every saved bill).
Choosing udhar without a customer opens the customer picker inside the sheet,
and with one it shows what they owe today and after this bill. Udhar is shown
as "On udhar", never counted as "Received".

Reproduced first as a component test mounting the real sheet in jsdom — 5 of 6
failed — and fixed until all 6 passed.

**Lesson.** Every non-cash payment was broken and nobody had noticed, because
cash is the default and a demo only ever taps the default. A screen whose
common path works tells you nothing about the path one tap away.

## A customer id was a timestamp (2026-09-28)

`addParty` minted `p-${Date.now()}`, so two customers created inside one
millisecond took the same id — and a khata balance is keyed by that id, so one
person's udhar would have read against another's name. Found by a duplicate-key
warning while building the phone layouts, which is the only reason anyone
noticed: a human at a counter cannot type two customers in a millisecond, but
the "new customer" button inside a tool, or any future import, can.

The item importer had already learnt this and said so in a comment
(`defaultNewId`); `addParty` and the transfer id had not. Both now use `uid()`,
which carries a random suffix. Nothing stored needs migrating — existing ids
stay valid, they were simply not guaranteed unique.

## An item's cost could not be typed to the paisa (2026-09-28)

The Cost, Retail and Wholesale boxes in the item editor were drawn straight
from the stored paise and reprinted as `(n / 100).toFixed(2)` on every
keystroke. Typing "6" produced "6.00" with the caret thrown to the end; the
next digit made "6.000", which `parse` refuses, so the field reset to "0.00". A
cost of ₹60.05 could not be entered at all — and a shop buying at ₹60.05 and
selling at ₹99 was recording a cost of ₹60.00 and a margin that was wrong on
every unit.

The Money screen's rupee box had already solved this: keep the text as typed,
parse it only when it parses, leave the last good value alone in between. The
item editor now does the same.

## The phone layouts were measured against the wrong height (2026-09-28)

Every phone layout in the app was built and checked against a viewport emulated
at a fixed size, and the shell asked for `height: 100vh`. On a real phone
`100vh` is the height the viewport has with the browser's URL bar COLLAPSED —
taller than what is actually visible while the bar is showing. Nothing in this
app scrolls at the page level, so the bottom strip of the shell sat behind the
browser's own chrome with no way to scroll it into view.

On the billing screen that strip is the bar carrying the bill: its item count,
its total, and the way into the bill itself. A shopkeeper on a phone could add
items and never see what was on the bill.

`100dvh` — with `100vh` kept first as the fallback — is the height as it
actually is, moment to moment. An emulated viewport cannot reproduce the
difference, which is why five rounds of layout work at 375×812 all passed.

## The dashboard's group line printed seven numbers with no names (2026-09-28)

The phone pass gave every store row a set of labelled figures and left the
laptop's eight columns behind a `narrow` check — except on the group total line,
where the seven `<span>`s were never guarded. On a phone that grid collapses to
one column, so under the four labelled figures came bills, revenue, cost of
goods, gross, expenses, net and margin, stacked, with nothing to say which was
which. Two adjacent rupee figures with no headings are worse than no figures.

Caught by measuring rather than reading: an element painted 477px into a 375px
screen, inside a scroller nobody asked for.

## A corrected bill was dated the day it was corrected (2026-09-29)

`commitEdit` cancels a bill and issues its replacement. The replacement went
through `commitSale` with no `at`, so it took `new Date()` — the moment of the
correction, not the moment of the sale. A bill rung up on Tuesday and corrected
on Thursday printed Thursday's date, and the shop handed a customer a bill
dated after the goods had left.

It was wrong in the books as well as on the paper. Every report here groups by
`event_time`, which CLAUDE.md defines as when the thing happened in the
business; the correction moved Tuesday's takings to Thursday, so the day the
shop actually traded was quietly understated and a day it had not was
overstated. The P&L, the daily takings chart and the plan's daily limit all
read from that field.

The replacement now carries the original's `eventTime` and the original's
biller — it is the same sale, corrected. What is new about the correction lives
on the cancellation row, which already carried who did it, when and why. The
invoice number is still new, from today's financial-year series, which is what
Rule 46(b) asks for.

