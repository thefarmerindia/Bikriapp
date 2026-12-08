# Deploying to a single VPS

One Ubuntu box in Bangalore running the API, Postgres and the web build. B2 holds
images and the shop documents. Written for a first deploy; every command is meant
to be pasted in order.

Replace `SERVER_IP` with the droplet's address and `bikriapp.com` with the domain.

---

## 0. Before you start

Have ready: the droplet IP, Cloudflare access to the domain, the Backblaze
credentials, and a Resend account.

**`pnpm start` runs the API through `tsx`, not through `dist/`.** The build emits
`dist/src/index.js`, and `node` cannot run it because `@myshop/domain` resolves to
TypeScript source (`exports: "./src/index.ts"`). tsx is a production dependency
for exactly this reason. Bundling with esbuild is the eventual fix; it is not a
thing to attempt on deploy day.

---

## 1. First contact and hardening

```bash
ssh root@SERVER_IP
```

```bash
apt update && apt -y upgrade
```

Create a non-root user to run the app. Node should never run as root.

```bash
adduser --disabled-password --gecos "" deploy && usermod -aG sudo deploy
```

```bash
rsync --archive --chown=deploy:deploy ~/.ssh /home/deploy
```

Firewall. Postgres is **not** opened — the API reaches it over localhost.

```bash
ufw allow OpenSSH && ufw allow 80 && ufw allow 443 && ufw --force enable
```

---

## 2. Install the runtime

Node 22, not 20: the AWS SDK warns that versions published after early 2027 will
require >= 22, and this box should outlive that.

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt install -y nodejs
```

```bash
corepack enable && corepack prepare pnpm@latest --activate
```

Postgres 17, to match what the schema was developed and audited against.

```bash
apt install -y postgresql-common && /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y
```

```bash
apt install -y postgresql-17 nginx certbot python3-certbot-nginx git
```

---

## 3. Database and the two roles

The application connects as `myshop_app`, which is `NOSUPERUSER NOBYPASSRLS`. A
superuser silently ignores every RLS policy, so this separation *is* the tenant
boundary (ADR-002, HISTORY).

```bash
sudo -u postgres createdb myshop
```

`0002_app_role.sql` creates `myshop_app` **without a password** — fine locally
with peer auth, not fine over TCP. Set one and keep it:

```bash
sudo -u postgres psql -c "ALTER ROLE myshop_app WITH PASSWORD 'PUT_A_LONG_RANDOM_PASSWORD_HERE';"
```

If the role does not exist yet, migrations create it; run this again afterwards.

---

## 4. Get the code on the box

The repository is private, so give the server a read-only deploy key.

```bash
su - deploy
```

```bash
ssh-keygen -t ed25519 -f ~/.ssh/id_ed25519 -N "" -C "bikri-prod-deploy" && cat ~/.ssh/id_ed25519.pub
```

Paste that into GitHub → the MyShop repo → **Settings → Deploy keys → Add**, read
access only. Then:

```bash
git clone git@github.com:Avneeshwork/MyShop.git ~/myshop && cd ~/myshop
```

---

## 5. Configuration

```bash
nano ~/myshop/.env
```

```
NODE_ENV=production
API_PORT=5070

# Who may call the API. Unset in production is a startup crash, by design.
ALLOWED_ORIGINS=https://app.bikriapp.com

# The app role, never the owner. A superuser here disables RLS entirely.
DATABASE_URL=postgres://myshop_app:THAT_PASSWORD@127.0.0.1:5432/myshop
ADMIN_DATABASE_URL=postgres://postgres@/myshop

# Sign-in codes. "dev" returns codes in the response and is refused here.
AUTH_OTP_CHANNEL=smtp
SMTP_HOST=smtp.resend.com
SMTP_PORT=2587
SMTP_USER=resend
SMTP_PASS=re_your_key
SMTP_FROM="Bikri <no-reply@bikriapp.com>"

# Object storage. ROTATE THIS KEY BEFORE GOING LIVE — see step 10.
B2_KEY_ID=...
B2_APP_KEY=...
B2_BUCKET=...
B2_ENDPOINT=s3.us-west-004.backblazeb2.com
B2_REGION=us-west-004
```

```bash
chmod 600 ~/myshop/.env
```

---

## 6. Install, migrate, and prove isolation

```bash
cd ~/myshop && pnpm install --frozen-lockfile
```

```bash
pnpm --filter @myshop/db migrate
```

**Do not skip this.** It is the only check that the tenant boundary exists:

```bash
pnpm --filter @myshop/db rls-audit
```

It must print `RLS audit passed.` If it reports the connection is a superuser,
`DATABASE_URL` is pointing at the wrong role — fix that before going further.

---

## 7. Run the API under systemd

```bash
exit    # back to root
```

```bash
nano /etc/systemd/system/bikri-api.service
```

```
[Unit]
Description=Bikri API
After=network.target postgresql.service

[Service]
Type=simple
User=deploy
WorkingDirectory=/home/deploy/myshop/apps/api
EnvironmentFile=/home/deploy/myshop/.env
ExecStart=/usr/bin/pnpm start
Restart=always
RestartSec=5
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
```

```bash
systemctl daemon-reload && systemctl enable --now bikri-api && systemctl status bikri-api --no-pager
```

```bash
curl -s localhost:5070/api/health
```

Expect `{"ok":true}`. If not: `journalctl -u bikri-api -n 50 --no-pager`.

---

## 8. The web build

Built on the server, pointed at the API's public origin.

```bash
su - deploy && cd ~/myshop
```

```bash
VITE_API_URL=https://api.bikriapp.com pnpm --filter @myshop/web build
```

```bash
VITE_API_URL=https://api.bikriapp.com pnpm --filter @myshop/site build
```

---

## 9. nginx and HTTPS

```bash
exit    # root again
```

```bash
nano /etc/nginx/sites-available/bikri
```

```
server {
  listen 80;
  server_name api.bikriapp.com;
  # 9 MB: the shop document caps at 8 MB and a rejected upload should be the
  # API's decision, not nginx's silent 413.
  client_max_body_size 9m;
  location / {
    proxy_pass http://127.0.0.1:5070;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}

server {
  listen 80;
  server_name app.bikriapp.com;
  root /home/deploy/myshop/apps/web/dist;
  index index.html;
  # A single-page app: unknown paths are routes, not missing files.
  location / { try_files $uri $uri/ /index.html; }
}

server {
  listen 80;
  server_name bikriapp.com www.bikriapp.com;
  root /home/deploy/myshop/apps/site/dist;
  index index.html;
  location / { try_files $uri $uri/ /index.html; }
}
```

```bash
ln -sf /etc/nginx/sites-available/bikri /etc/nginx/sites-enabled/ && rm -f /etc/nginx/sites-enabled/default && nginx -t && systemctl reload nginx
```

nginx needs to traverse the deploy user's home:

```bash
chmod o+x /home/deploy
```

Certificates. **Cloudflare proxy must be grey (DNS only) right now** or the
challenge fails:

```bash
certbot --nginx -d api.bikriapp.com -d app.bikriapp.com -d bikriapp.com -d www.bikriapp.com
```

Renewal is installed automatically; confirm with `certbot renew --dry-run`.

### HSTS, and the `add_header` trap

Every https answer carries:

```
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
```

It lives in `snippets/bikri-tls.conf`, which every https server block includes.
It is what stops a phone from making one plain-http hop when somebody types
`bikriapp.com` — that hop is what Chrome labels "Not secure".

**nginx does not inherit `add_header` into a location that declares one of its
own.** Every location here that sets `Cache-Control` therefore repeats the HSTS
line. The same rule had already cost the operator console its protections: each
admin page is served through `location = /index.html`, which sets
`Cache-Control`, so the server-level `X-Robots-Tag` and `X-Frame-Options` were
being dropped on every response. Both are repeated in that location now.

Check it after any nginx change:

```bash
curl -sI https://app.bikriapp.com/ | grep -i strict-transport
curl -sI https://admin.bikriapp.com/ | grep -iE 'x-frame|x-robots'
```

`max-age` is a year and covers subdomains, so **every** `*.bikriapp.com` name
must stay on https for at least that long — a browser that has seen this header
will refuse a plain-http subdomain rather than warn. The domain is not on the
preload list, which is deliberate: preload is very slow to undo, and it is the
only thing that would also cover a device's very first visit.

---

## 10. Before you tell anyone the address

**Rotate the Backblaze application key.** It was committed to the repository once
(HISTORY, A-012). Create a new key in Backblaze scoped to this bucket, put it in
`~/myshop/.env`, `systemctl restart bikri-api`, then delete the old key.

**Verify the sending domain in Resend.** `onboarding@resend.dev` only delivers to
the address that owns the account, so sign-in codes will not reach a real
customer until `bikriapp.com` is verified with SPF and DKIM records in Cloudflare.
Until then nobody but you can sign up.

---

## 11. Smoke test

```bash
curl -s https://api.bikriapp.com/api/health
```

Then open `https://app.bikriapp.com`, create a shop with a real email, and check
the code arrives. Watch it happen:

```bash
journalctl -u bikri-api -f
```

---

## Afterwards

- `systemctl restart bikri-api` after any `.env` change
- Deploy an update. Production runs a **release branch**, not `main` — `git pull`
  would ship unapproved work (see "The server is on a release branch" below).
  Name the branch that is live:

  ```bash
  su - deploy -c 'cd ~/myshop && git fetch origin && git checkout -B release/2026-09-12 origin/release/2026-09-12 && pnpm install --frozen-lockfile && pnpm --filter @myshop/web build'
  systemctl restart bikri-api && systemctl is-active bikri-api
  ```

  Restart the API whenever `apps/api` changed. Run `pnpm --filter @myshop/db migrate`
  only when the branch carries a new migration.
- Turn the Cloudflare proxy orange once certificates are issued, if you want its
  caching and DDoS protection
- **A backup that has never been restored is not a backup** (TASKS 29). DigitalOcean
  snapshots cover the box; the shop documents live in B2 and are not covered by them.

---

## Two things that cost time on the first real deploy

**DigitalOcean blocks outbound SMTP.** Ports 25, 465 and 587 are all blocked on a
new account; 2587 is open, and Resend publishes it for exactly this case. The
symptom is not an error — the signup request *hangs* and eventually logs
`Connection timeout`, which looks like a bug in the app rather than a network
policy. Check it directly before assuming anything:

```bash
timeout 10 bash -c 'cat < /dev/null > /dev/tcp/smtp.resend.com/2587' && echo open || echo blocked
```

`email.ts` only forces implicit TLS on port 465, so 2587 negotiates STARTTLS and
needs no code change.

**Certbot works fine through Cloudflare's orange cloud** — the proxy passes
`/.well-known/acme-challenge/` to the origin. What breaks issuance is nginx: the
API vhost proxies every path to the API, and the SPA vhosts rewrite unknown paths
to `index.html`. Either swallows the challenge. A `location ^~
/.well-known/acme-challenge/` served from disk, above those rules, in every
server block, is what makes it work.

A 521 from Cloudflare before certificates exist is expected, not a fault: the
proxy is reaching for origin:443 and nothing is listening there yet.

Also: nginx 1.24 has no standalone `http2 on;` directive — that is 1.25+. On
24.04 it is `listen 443 ssl http2;`.

---

## The server is on a release branch, not `main` (13 September 2026)

**`git pull` on the server is no longer the deploy command.** Read this before
the next deploy.

Production is checked out on **`release/2026-09-12`** = `8db6c72` (what was live)
plus exactly two cherry-picked fixes: the A4 bill and udhar at payment. It is
NOT on `main`.

That was deliberate. `main` also carries three commits that have not been
approved for release and would change what customers get:

| Commit | Why it is not live |
|---|---|
| `2130dc3` | Stored balances — migrates every shop document v9 → v10 |
| `f9efaa9` | Subscription — Starter drops 100 → 10 bills/day, paid tiers stop being self-serve, needs migration `0009` |
| `33ef271` | Org-id guard and dead-code removal — safe, but rides along with the above |

**So a plain `git pull` on the server would ship all of it**, including a
database migration nobody has run and a plan change every existing shop would
feel the same morning.

To ship another narrow fix, do what was done here: branch from the live commit,
cherry-pick only the wanted commits, verify, push the branch, and
`git checkout -B <branch> origin/<branch>` on the server.

To go back to shipping `main` in full — once the subscription work is approved —
run `pnpm --filter @myshop/db migrate` first, because `0009` will be pending.
