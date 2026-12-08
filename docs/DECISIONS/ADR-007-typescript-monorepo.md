# ADR-007 — TypeScript end to end, pnpm workspaces

**Context.** One operator, broad surface area, and a hard requirement that client and
server never compute different totals.

**Options.** (a) Go API + TS client. (b) Python API + TS client. (c) TypeScript both.

**Choice.** (c). pnpm workspaces + Turborepo; Fastify on the server; Vite PWA client.

**Why.** `packages/domain` must run **unchanged** on the device and on the server —
that is the mechanism that makes the offline total and the server total provably
identical. Two languages means two implementations of the tax engine and a whole class
of divergence bugs. Go would be leaner at runtime, but the runtime is not the
bottleneck; correctness across the sync boundary is.

**Cost if wrong.** Node uses more memory per request than Go. Acceptable at the
projected write rate (~115/sec average at 100k tenants, arriving batched). If a single
endpoint becomes hot it can be rewritten behind the same contract.
