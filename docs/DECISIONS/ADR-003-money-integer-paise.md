# ADR-003 — Money is `bigint` paise

**Context.** The prototype stores every amount as SQLite `REAL` and derives GST by
division. Floats cannot represent 0.1 exactly.

**Options.** (a) Float. (b) `numeric`/decimal. (c) Integer paise.

**Choice.** (c), with a `Money` type in `packages/domain` and a lint rule forbidding
raw arithmetic on currency fields.

**Why.** Integers are exact, fast, and serialise to JSON without precision loss —
which matters because these values cross a device/server boundary on every sync.
`numeric` is also exact but is slower and still invites accidental float coercion in
JavaScript. Tax is computed per line, rounded once, then summed; the residual goes to
an explicit `round_off_paise` field rather than disappearing.

**Cost if wrong.** Sub-paise pricing (fuel, some wholesale) cannot be represented.
Accepted: retail in India bills to the paise, and the unit can be widened to
millipaise later since the storage type is already integer.
