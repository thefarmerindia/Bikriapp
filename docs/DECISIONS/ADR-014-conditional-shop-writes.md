# ADR-014 — A save must say which version it is replacing

**Context.** The whole shop is one document at `orgs/<orgId>/state.json`, read and
written whole. Nothing said which version a write was replacing, so the server
took every `PUT` at face value.

That is not a theoretical gap. Measured, on a real account: two devices read the
same shop, one recorded a sale, the other recorded a different sale a moment later,
and the second write erased the first. **Both devices reported success.** The shop
would find out at closing, if at all — the till showing a total that no bill
accounts for is exactly the kind of error that makes a shopkeeper abandon billing
software altogether.

**Options.**
(a) Leave it. Document "use one device at a time".
(b) Last-write-wins, but keep a backup copy of the overwritten document.
(c) A version on every write: the server refuses a save whose base is stale.
(d) Build the real sync engine now — per-entity operations, an outbox, and a merge.

**Choice.** (c). The revision is the SHA-256 of the stored bytes, sent back as
`If-Match`; a mismatch is `409` and carries the winning document with it.

**Why.** (a) is not a position anybody can hold once the same owner has a phone and
a counter, which is the normal case, not the edge case. (b) keeps the data but still
lies to the user at the moment it matters, and turns recovery into a support ticket.
(d) is the right end state and is specified in `SYNC_PROTOCOL.md`, but it is weeks
of work, and until it exists every day carries this risk.

(c) is small and changes the failure from silent to loud, which is the property that
actually matters. A hash costs nothing to compute, needs no stored counter that
could disagree with the file, and needs no migration. The refusal returns the
current document, so the client does not have to guess what it lost to, and the user
is given a choice instead of a surprise.

**Cost if wrong.** Two costs, both accepted deliberately.

Read-then-write is **not atomic**: two saves inside the same read window can still
both succeed. This narrows the window from minutes to milliseconds; it does not
close it. Closing it needs a compare-and-set the object store does not offer, or
`packages/sync`.

And a refused save currently offers only "reload and lose your local edit". That is
honest but blunt — the change is never lost silently, it is discarded *by the
user's own click*. A merge is what `packages/sync` adds; a wrong automatic merge
would put the silence back.
