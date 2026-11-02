# Deploying RuyaFlow to ruyaflow.ruyalab.com

Self-hosted: Node 24 LTS + PM2 behind Apache, PostgreSQL 18, DNS on Cloudflare.

## 1. Server prerequisites (once)

A Linux server with a public IP (not a laptop behind NAT), with sudo:

```bash
# Node 24 LTS (latest security release), pnpm 10, PM2
corepack enable && corepack prepare pnpm@10 --activate
sudo npm i -g pm2

# Apache modules
sudo a2enmod proxy proxy_http headers ssl rewrite

# PostgreSQL 18: create a dedicated role and database
sudo -u postgres createuser --pwprompt ruyaflow
sudo -u postgres createdb -O ruyaflow ruyaflow
```

## 2. DNS (Cloudflare, ruyalab.com zone)

| Type | Name | Content | Proxy |
|---|---|---|---|
| A | `ruyaflow` | server public IPv4 | Proxied (orange cloud) |

SSL/TLS mode: **Full (strict)**. Create a Cloudflare Origin Certificate for
`ruyaflow.ruyalab.com` and save it as `/etc/ssl/ruyaflow/origin.pem` + `origin.key` (key `chmod 600`).

## 3. App

```bash
cd /var/www && git clone https://github.com/hiteshgitt/ruyaflow.git && cd ruyaflow
pnpm install --frozen-lockfile
pnpm audit --prod          # patch any high/critical before going live
```

Create `.env.production.local` (never committed):

```bash
DATABASE_URL=postgres://ruyaflow:<password>@127.0.0.1:5432/ruyaflow
BETTER_AUTH_SECRET=<openssl rand -base64 32>
BETTER_AUTH_URL=https://ruyaflow.ruyalab.com
SMTP_HOST=<provider>
SMTP_PORT=587
SMTP_USER=<user>
SMTP_PASSWORD=<password>
SMTP_FROM="RuyaFlow <no-reply@ruyalab.com>"
STORAGE_DIR=/var/lib/ruyaflow/uploads   # outside the app dir so deploys don't touch uploads
```

`BETTER_AUTH_URL` must be exactly the public URL, or sign-in fails with "Invalid origin"
and invitation links point to the wrong host.

```bash
sudo mkdir -p /var/lib/ruyaflow/uploads && sudo chown $USER /var/lib/ruyaflow/uploads
set -a && . ./.env.production.local && set +a && pnpm db:migrate
pnpm build
pm2 start deploy/ecosystem.config.cjs && pm2 save && pm2 startup   # follow the printed command
```

Do **not** run `pnpm db:seed` in production (it creates demo accounts with a known password).

## 4. Apache

```bash
sudo cp deploy/apache/ruyaflow.ruyalab.com.conf /etc/apache2/sites-available/
sudo a2ensite ruyaflow.ruyalab.com && sudo apache2ctl configtest && sudo systemctl reload apache2
```

Check: `curl -I https://ruyaflow.ruyalab.com` → `200`, then sign in.

## 5. Updating

```bash
cd /var/www/ruyaflow && git pull
pnpm install --frozen-lockfile && pnpm audit --prod
pg_dump -Fc "$DATABASE_URL" > ~/backups/ruyaflow-$(date +%F-%H%M).dump   # before migrations
set -a && . ./.env.production.local && set +a && pnpm db:migrate
pnpm build && pm2 reload ruyaflow
```

## 6. Backups

`deploy/ruyaflow-backup.sh` dumps the database (verified with `pg_restore --list`) and tars
the uploads into `~/backups`, keeping 14 days. Install it once:

```bash
mkdir -p ~/bin ~/backups && chmod 700 ~/backups
cp deploy/ruyaflow-backup.sh ~/bin/ && chmod 700 ~/bin/ruyaflow-backup.sh
# 21:00 UTC = 02:30 IST
echo '0 21 * * * $HOME/bin/ruyaflow-backup.sh >> $HOME/backups/backup.log 2>&1' | crontab -
```

Restore (test into a scratch database first, then swap in for real):

```bash
sudo -u postgres createdb ruyaflow_restore_test
sudo -u postgres pg_restore --no-owner -d ruyaflow_restore_test ~/backups/ruyaflow-<stamp>.dump
```

Backups sit on the same VM, so they protect against bad migrations and mistakes, not
against losing the VM. Copy them off-site (e.g. Oracle Object Storage) before a real pilot.

## Still to do before a real pilot (roadmap Phase 3)

- Off-site copy of backups; uptime/error monitoring.
- pg-boss worker process for emails and expiries.
- Content-Security-Policy.

Auth rate limiting keys on the client IP: Apache's mod_remoteip resolves it from
Cloudflare's `CF-Connecting-IP` (and strips that header), and the vhost passes it on as
`X-Real-IP`, which Better Auth reads. Keep that `RequestHeader set X-Real-IP` line.
