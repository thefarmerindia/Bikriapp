# ops

Scripts that run on the production box, kept here so they are reviewable and
survive the droplet.

Installed to `/usr/local/bin/` (mode 700, root):

| Script | When | What |
|---|---|---|
| `myshop-backup` | nightly, `/etc/cron.d/myshop-backup` at 21:00 UTC (02:30 IST) | `pg_dump --format=custom` to `/var/backups/myshop`, 14 days retained, `latest.dump` symlink |
| `myshop-verify-restore` | by hand, and after any change to the backup | restores `latest.dump` into a throwaway database and compares row counts **and RLS policy count** against live |

## What the backup does not cover

Postgres holds accounts, sessions, memberships and stores. **The shop documents
are not in it** — they live in B2 at `orgs/<orgId>/state.json`. Losing Postgres
locks every shop out of books that still exist; losing the B2 bucket loses the
books. They need separate thinking.

## Two bugs this had on the first attempt

Both would have surfaced only in an emergency, which is the worst time to find
them:

1. **The dump was written by root with `umask 077`**, so `pg_restore` — which
   runs as `postgres` — got `Permission denied` reading it. `pg_dump` now writes
   the file itself with `-f` rather than through a shell redirect.
2. **`find` ran with a cwd of `/root`** as the postgres user and failed to restore
   its working directory. Everything now runs from the backup directory.

The restore check exists because of these. It is why `myshop-verify-restore`
compares the **policy count** and not just rows: a restore that quietly lost the
RLS policies would look perfectly healthy and have no tenant isolation at all.
