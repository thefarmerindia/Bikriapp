# Where each owner's data lives, and how separate it really is

The short answer: **a shop's business data is already in its own file, in its own
folder, and no other shop can name it.** What is shared is the sign-in layer, and
that is shared on purpose.

Verified by `tools/tenant-audit.ts` (48 checks, against a live server) and
`tools/rls-audit.ts`. Neither is decoration: run both before shipping.

---

## The two stores, and why there are two

| | What it holds | Separation |
|---|---|---|
| **Object storage (B2)** | Items, invoices, stock, khata, parties, expenses, settings, images | **A separate file per owner** at `orgs/<orgId>/…` |
| **Postgres** | Users, sessions, memberships, orgs, stores | One database, **row-level security** per org |

**Everything a shop actually trades on is in the first row.** Every item, every
bill, every rupee of credit is in `orgs/<orgId>/state.json` — one document, in that
owner's own folder, with the same B2 credentials serving all of them. Two owners
share a bucket the way two tenants share a building: same front door, different
locks, and neither can open the other's.

The prefix comes **from the session**, never from the request. This is the whole
mechanism, so it is worth being precise about:

```ts
export function orgPrefix(orgId: string): string {
  if (!/^[0-9a-f-]{36}$/i.test(orgId)) throw new RangeError('orgId must be a uuid');
  return `orgs/${orgId}`;
}
```

There is no route that takes an org id from the caller. Asking for another shop's
key returns **404, not 403** — telling someone an object exists but is not theirs is
itself a disclosure. The audit tries five spellings of that attack, including
traversal and encoded separators.

## Why sign-in is not separated, and cannot be

Sign-in takes a phone number and a password. Until the password is verified there
is **no way to know which shop is being asked for** — that is the thing being
looked up. A database per owner would need a lookup table saying which phone lives
in which database, which is the shared table again, wearing a hat.

So `users`, `sessions`, `memberships` and `orgs` share one database, and Postgres
enforces the boundary itself:

- Every tenant table has RLS **enabled and forced** — forced matters, because an
  unforced policy does not apply to the table's owner.
- The app connects as `myshop_app`, which is `NOSUPERUSER NOBYPASSRLS`. A superuser
  ignores every policy including a forced one; the API refuses to boot as one, and
  the audit refuses to report anything at all. This is not hypothetical — RLS was
  completely inert once for exactly this reason (`HISTORY.md`).
- The application does not write `WHERE org_id = …` as its isolation. It declares
  who is asking (`app.org_id`) and the database does the rest. **An application
  that cannot forget is the point.**

## Would a database per owner be better?

Not for this product, and not at the stated scale.

**It would add almost nothing.** The data an owner would most want physically
separated — their bills, their stock, their khata — is *already* in a file of its
own. Splitting the remaining four tables buys separation of phone numbers and
password hashes.

**It would cost a great deal.** A hundred thousand shops means a hundred thousand
databases: every migration runs a hundred thousand times and fails partway on some
unknown number of them; connection pooling stops working the way it does; a single
Postgres box, which is the whole cost model here, is no longer possible.

**And the failure it guards against is not the likely one.** Cross-tenant leaks in
practice come from application bugs — a forgotten filter, a client-supplied id —
and RLS with a non-bypassing role is the specific defence against those. That
defence is in place and is tested twice over.

**When it would change:** a customer contractually requiring physical separation,
or data residency rules. Both are answerable per-org later, because `orgs.id`
already partitions everything; the object storage would need nothing at all.

## What is NOT separated, and should be known

- **An employee restricted to one store still receives the whole org document.**
  The UI scopes them to their store, but the API sends one file per org, so a
  determined employee reading the network tab could see other branches' figures.
  Real, and not a cross-*owner* leak. It closes when the domain endpoints replace
  the one-document model (TASKS 15–17).
- **Images share one bucket** under per-org prefixes, served only through the API,
  which checks the prefix against the session on every read.
- **The document is one file with a ceiling** — see `STATE.md`. That is a
  durability limit, not an isolation one.
