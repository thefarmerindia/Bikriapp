# Runbook — local setup

## Symptom

`make up` fails with "docker not installed", or `make verify` cannot find `pnpm`.

## What is actually installed (checked 2026-09-08)

| Tool | Status |
|---|---|
| Node | v20.11.1 — **the platform targets Node 22+**, so this needs upgrading |
| pnpm | present |
| bun | present |
| Python | 3.12.4 |
| **Docker** | **not installed** — required for Postgres and Redis |
| **psql** | **not installed** — useful for inspecting the database |

## Fix

```bash
brew install --cask docker    # then launch Docker.app once to start the daemon
brew install libpq && brew link --force libpq   # gives psql
brew install node@22
```

Then:

```bash
make up          # starts Postgres 17 + Redis
make migrate
make verify
```

## Prevention

`make up` preflight-checks for Docker before trying to start anything, so the
failure names the cause instead of printing a compose stack trace.

## Note on the prototype

`client/` and `server/` are npm-managed and need none of the above — they run on
SQLite with `make proto`. Do not run `pnpm install` at the repository root
expecting to manage them; `pnpm-workspace.yaml` deliberately excludes both.
