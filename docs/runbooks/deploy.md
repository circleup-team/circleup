# Demo server runbook (deploy, start, stop, redeploy, roll back)

Owner: Person E (platform). Task: E-03. Applies to the single demo server only.

- Site: https://app.beyondbug.xyz (web app, API, and LiveKit signalling at /livekit)
- Server: AWS EC2 `circleup-demo`, Ubuntu 24.04, region ap-southeast-2 (Sydney), Elastic IP 3.104.172.73
- Access: AWS console > EC2 > Connect > Session Manager. There is no SSH (port 22 is closed on purpose).
- Code: `~/circleup` on the server, branch from `main`. Deploy files live in `deploy/`.

All commands run from `~/circleup` in Bash. `C` below is just shorthand for the long compose command.

```bash
cd ~/circleup
C="sudo docker compose -f docker-compose.yml -f deploy/docker-compose.prod.yml"
```

Run the two lines above first in every new terminal session (a new SSM session starts in a different folder
and does not remember `C`).

## Rules that keep the demo alive

1. Never run `$C down -v` or `docker volume rm` on a running demo. That deletes the database and uploads.
2. Never `cat .env`, paste it anywhere, or commit it. It holds every password. `.env` and `deploy/generated/` are in `.gitignore`.
3. Do not stop the EC2 instance without a reason. Stopping is safe for the data (the disk and Elastic IP stay), but the demo is down until it starts again.
4. Only ports 80, 443, 7881 and 7882/udp are open to the internet. Do not publish any other port.
5. **Never run a smoke or test script against this server, least of all before a review.** See the next section.

## Smoke and test scripts: local stack only

`infra/scripts/*-smoke.mjs`, `tests/c18-gateway.mjs`, `tests/e2e/cp3` and `tests/load` create test users, groups and
payments, and some switch admin rules (for example payments on and off) for everyone while they run. On the demo server
reviewers would see all of that.

- The scripts refuse to start when the gateway is on another computer, or when the checkout is a deployed server
  (`deploy/generated/` exists or `.env` has `PUBLIC_HOST`).
- `ALLOW_SERVER_SMOKE=1` in front of the command allows one run. Use it only with Person E's OK, never before or during a
  review, and take a backup first. Do not `export` it and do not put it in `.env`.
- Scripts that change rules (`cp2-smoke`, `d26-payment-smoke`, `cp3-demo`) save the rules of all nine services first and
  put exactly those back at the end, also after a failed check or Ctrl+C. The last line says what was put back. After a
  crash of the computer or a closed terminal, check the Admin > Rules pages by hand.
- Test users, groups and payments stay in the database. Only the rules are put back.

To check the server after a deploy, use "Check status" above and click through the site.

## Check status

```bash
$C ps --format "table {{.Name}}\t{{.Status}}"
```

Healthy = every row says `Up` and, where a health check exists, `(healthy)`. apisix, caddy, etcd and minio have
no health check, so plain `Up` is normal for them. Java services need 1 to 3 minutes after a start to turn healthy.

Logs of one service (replace the name):

```bash
sudo docker logs --tail 50 circleup-payment-service-1
```

Quick outside check (from any computer):

```bash
curl -sI https://app.beyondbug.xyz | head -3
```

Expect `HTTP/2 200`.

## Start (everything)

```bash
$C up -d
```

## Stop (everything, data kept)

```bash
$C stop
```

`stop` keeps containers and data. Start again with `$C up -d`.

## Redeploy (new code from GitHub)

1. Get the code:

```bash
git fetch origin --tags
git checkout main
git merge --ff-only origin/main
```

If `--ff-only` refuses, the server branch has diverged. Stop and ask Person E before forcing anything.

Until the deploy PR (the one that adds `deploy/`) is merged into `main`, the server runs the branch `ops/prod-deploy`
instead. In that period use `git merge origin/main` on that branch and skip the `git checkout main` line.

2. Rebuild only what changed (two images at a time, because the server has 8 GB RAM), in the background so a
dropped terminal does not kill the build:

```bash
export COMPOSE_PARALLEL_LIMIT=2
nohup $C build > ~/build.log 2>&1 &
```

Watch it with `tail -3 ~/build.log`. When the `[1] + Done` line appears and the log has no `ERROR`, go on.

3. If the web app (`frontend/web`) changed, rebuild its files:

```bash
$C --profile build run --rm web-build
```

4. Apply:

```bash
$C up -d
```

5. Wait 2 minutes, then check status (see above) and open the site on a phone with mobile data.

Database changes (Flyway migrations) run automatically when a service starts.

## Roll back (go to an older version)

1. Pick the older version: a tag such as `v1.0-demo`, or a commit id from `git log --oneline -10`.

```bash
git checkout v1.0-demo
```

2. Rebuild and apply exactly as in "Redeploy" steps 2 to 4.

Limits of rolling back, so nobody is surprised:
- Database migrations only go forward. If the newer version added a migration, the older code runs against the newer
  database. That usually works for added columns or tables, but is not guaranteed. For anything bigger, restore from backup (see `infra/backup/` once E-04 is done).
- The `deploy/` files must exist in the version you check out. They are in `main` only after the deploy PR is merged,
  so tag `v1.0-demo` only after that merge.
- To return to the latest code afterwards: `git checkout main && git merge --ff-only origin/main`.

## First-time setup (already done, kept for rebuilding the server)

1. Launch the EC2 instance (see the AWS foundation notes), attach the Elastic IP, add DNS A records for `app` and `lk`
   (DNS only, not proxied).
2. Install Docker Engine and the Compose plugin from Docker's official apt repository.
3. `git clone https://github.com/circleup-team/circleup.git ~/circleup`
4. Internal certificates: `cd infra/certs && CERT_KEY_PERMS=644 bash ./generate-certs.sh && cd ../..`
5. Secrets: `PUBLIC_HOST=app.beyondbug.xyz PUBLIC_IP=3.104.172.73 bash deploy/gen-env.sh`
   (creates `.env` and `deploy/generated/init.sql`, never overwrites an existing `.env`).
6. Demo setting: `echo 'GROUP_MIN_ACCOUNT_AGE=PT0S' >> .env`. Without it, new accounts cannot accept a group invite for 24 hours.
   This turns an anti-spam rule off on purpose for the demo. Remove it for a real launch.
7. Build the web files and the images (see "Redeploy" steps 2 and 3), then `$C up -d`.

## Problems we already hit (and the fix)

| Symptom | Cause | Fix |
|---|---|---|
| Build fails with `payment-service/pom.xml: not found` | `.dockerignore` of auth/group/location did not allow the payment pom | Fixed in `main` (PR #198). Merge latest `main`. |
| expense/media services restart with `password authentication failed` | Postgres skipped its init script because it could not read `init.sql` | `sudo chown 70:70 deploy/generated/init.sql`, then recreate the empty Postgres volume (only on a brand-new database): `$C down`, `sudo docker volume rm circleup_postgres_data`, `$C up -d`. `gen-env.sh` now does the chown itself. |
| payment-service stays `unhealthy` | It looked for Redis on localhost | Fixed in `main` (PR #199). Redeploy. |
| Accept invite says "does not meet the minimum age requirement" | The rule is about the age of the account (24 h), not the person | Set `GROUP_MIN_ACCOUNT_AGE=PT0S` in `.env`, then `$C up -d group-service`. |
| Site shows a certificate warning | Caddy could not get or renew the Let's Encrypt certificate | `sudo docker logs --tail 40 circleup-caddy-1`. Ports 80 and 443 must be open and DNS must point at the Elastic IP. |
| Docker build is killed or the server freezes | Out of memory | Build with `COMPOSE_PARALLEL_LIMIT=2`, in the background with `nohup`. |
| Photos do not upload or show (`/circleup-media/...` returns the home page) | Caddy did not send that path to APISIX | `deploy/Caddyfile` must list `/circleup-media/*` in the `@gateway` line (fixed). Apply it with `$C restart caddy` (a plain reload can read the old file after a `git merge`). |
| chat-service restarts with `password authentication failed for user "chat_user"` | The database was created before chat existed, so `chat_user` and `chat_db` are missing. `init.sql` runs only on a new volume. | On an existing server, add them once (see "Add the chat database to an existing server"). `gen-env.sh` now covers new servers. |
| Live chat or the bell shows "Reconnecting" (WebSocket answered 403 by the service) | chat-service and group-service only allow `localhost` as the page origin by default | `deploy/docker-compose.prod.yml` sets `CIRCLEUP_WEBSOCKET_ALLOWED_ORIGIN_PATTERNS` to `https://$PUBLIC_HOST` for both. After a pull: `$C up -d chat-service group-service`. |
| A new service restarts with `Missing certificates or unrecognized format` | Internal certificates were made before that service existed, so Docker created empty folders where the `.crt`/`.key` files should be | `sudo rmdir` the empty folders under `infra/certs/<service>/`, run `CERT_KEY_PERMS=644 bash infra/certs/generate-certs.sh` (keeps the existing CA), then `$C up -d --force-recreate --no-deps <service>`. Do this before `up -d` whenever a service is new. |
| Pasted multi-line commands run together in the SSM terminal | The browser terminal merges fast pastes | Paste one command per line. |
| Grafana login loop or 401 after the basic-auth prompt | The browser re-sends the Caddy basic-auth credentials to Grafana, which treats them as a (failing) Grafana login | Keep `header_up -Authorization` in the `reverse_proxy` block of `deploy/caddy-grafana.caddy`, then restart caddy. |

## Add the chat database to an existing server (one time)

Only needed on a server whose Postgres volume was created before chat-service was added.
The password is generated on the server and never printed.

**After wiping the Postgres volume:** a fresh volume runs `deploy/generated/init.sql`, but an `init.sql` older than `main` has no chat objects, so the stack comes up without `chat_user`/`chat_db` even on a clean database. Check the file you will actually load:

```bash
grep -c 'CREATE USER chat_user' deploy/generated/init.sql
```

`0` means it is stale. Regenerate it with `deploy/gen-env.sh`, or create the two objects by hand with the password already in `.env` (next). If `CHAT_DB_PASSWORD` is not set yet:

```bash
grep -c '^CHAT_DB_PASSWORD=' .env
```

If that prints `0`:

```bash
echo "CHAT_DB_PASSWORD=$(openssl rand -hex 24)" >> .env
```
```bash
PW=$(grep '^CHAT_DB_PASSWORD=' .env | cut -d= -f2)
```
```bash
printf "CREATE USER chat_user WITH PASSWORD '%s';\nCREATE DATABASE chat_db OWNER chat_user;\nGRANT ALL PRIVILEGES ON DATABASE chat_db TO chat_user;\n" "$PW" | $C exec -T postgres psql -U circleup -d postgres -v ON_ERROR_STOP=1
```

Expect `CREATE ROLE`, `CREATE DATABASE`, `GRANT`. Then `$C up -d chat-service` (after the image is built).

## Google sign-in ("Continue with Google")

Off until a client id is set: with `GOOGLE_CLIENT_ID` empty the endpoints return 503 and the web button is hidden. The client id is a public value, not a secret, so no secret is stored anywhere.

1. In Google Cloud Console, APIs & Services -> Credentials, create an OAuth client of type **Web application**.
2. Under **Authorized JavaScript origins** add `https://app.beyondbug.xyz`. No redirect URI is needed (the browser sends the ID token straight to our API).
3. Copy the client id (ends in `.apps.googleusercontent.com`) into `.env` on the server:

```bash
echo "GOOGLE_CLIENT_ID=<the client id>" >> .env
```

4. The client id is baked into the web bundle at build time, so rebuild the web and recreate auth-service:

```bash
$C --profile build run --rm web-build
$C up -d --force-recreate auth-service
```

To turn it off again, clear `GOOGLE_CLIENT_ID` in `.env` and repeat step 4.

## "Forgot password" e-mails

Without `SMTP_HOST` no e-mail is sent, and auth-service logs that a link was made, without the link. To send them, add the account of a real mail server to `.env` on the server (the password stays there, never in git), then recreate auth-service:

```bash
cat >> .env <<'EOF'
FRONTEND_URL=https://app.beyondbug.xyz
SMTP_HOST=<mail server>
SMTP_PORT=587
SMTP_USERNAME=<user name>
SMTP_PASSWORD=<password>
SMTP_STARTTLS=true
MAIL_FROM="CircleUp <no-reply@beyondbug.xyz>"
EOF
$C up -d --force-recreate auth-service
```

`FRONTEND_URL` is where the link in the e-mail leads. Mailpit is for laptops only and never starts here. If many people share one network address (a class on the same Wi-Fi), raise `PASSWORD_RESET_MAX_PER_IP` (default 3 requests in 15 minutes). To turn the feature off, set `FEATURE_PASSWORD_RESET=false` in `config/feature-flags.env`, rebuild the web and recreate auth-service.

### Amazon SES as the mail server

SES is the `SMTP_*` values above. Host `email-smtp.ap-southeast-2.amazonaws.com`, port `587`, STARTTLS. `SMTP_USERNAME`/`SMTP_PASSWORD` are the **SMTP credentials of an IAM user** (SES console -> SMTP settings -> Create SMTP credentials), not an AWS access key.

That IAM user needs `ses:SendRawEmail` allowed on **both** the domain identity **and** the identity's default configuration set, or SES rejects the send. Minimal policy:

```json
{ "Effect": "Allow", "Action": "ses:SendRawEmail",
  "Resource": [
    "arn:aws:ses:ap-southeast-2:<account-id>:identity/beyondbug.xyz",
    "arn:aws:ses:ap-southeast-2:<account-id>:configuration-set/<default-config-set>"
  ] }
```

Test the login from the server without ever showing the credentials (filter to server replies only; the `>` lines that carry the base64 auth are dropped):

```bash
curl -v --ssl-reqd 'smtp://email-smtp.ap-southeast-2.amazonaws.com:587' \
  --user '<smtp-username>' \
  --mail-from 'no-reply@beyondbug.xyz' --mail-rcpt '<you>@example.com' \
  --upload-file /dev/null 2>&1 | grep '^< '
```

Leaving the password off `--user` makes curl prompt for it. The prompt is hidden here because the output is piped through `grep`, so just type the password and press Enter.

Read the replies in order: `235 Authentication successful` proves only the **login**. A working send ends with `250 Ok` after the message data. A `554 Access denied ... not authorized to perform ses:SendRawEmail` **after** a `235` means the login worked but the IAM policy is missing the `ses:SendRawEmail` permission (on the identity or its default configuration set). `530` means the credentials or STARTTLS are wrong.

## Enable online payments (GLOBAL rule)

Payments stay off until a `GLOBAL` rule in `payment_db.rules` has `payments_enabled = true`. The V2 migration seeds that row **disabled**, so enabling it is an upsert. `max_amount_cents` is the per-payment ceiling in paise (`500000` = ₹5,000):

```bash
$C exec -T postgres psql -U circleup -d payment_db -v ON_ERROR_STOP=1 -c \
"INSERT INTO rules (scope_type, scope_id, payments_enabled, max_amount_cents)
 VALUES ('GLOBAL','GLOBAL', true, 500000)
 ON CONFLICT (scope_type, scope_id) DO UPDATE
   SET payments_enabled = true, max_amount_cents = 500000;"
```

Check it:

```bash
$C exec -T postgres psql -U circleup -d payment_db -v ON_ERROR_STOP=1 -c \
"SELECT scope_type, scope_id, payments_enabled, max_amount_cents FROM rules WHERE scope_type='GLOBAL';"
```

Expect one `GLOBAL | GLOBAL | t | 500000` row. To pause payments again, run the upsert with `payments_enabled = false`.

## Razorpay (test mode)

Three values in `.env` (then `$C up -d --force-recreate payment-service`):

```bash
RAZORPAY_KEY_ID=<rzp_test_... key id>
RAZORPAY_KEY_SECRET=<test key secret from the dashboard>
RAZORPAY_WEBHOOK_SECRET=<a secret we invent, see below>
```

- **IP whitelist:** in the Razorpay dashboard the API key's IP allow-list must include the server's Elastic IP `3.104.172.73`, or signed calls are refused.
- **Webhook:** add `https://app.beyondbug.xyz/api/v1/payments/webhook` and subscribe to exactly `order.paid` and `payment.captured` (the service ignores any other event).
- **Webhook secret:** `RAZORPAY_WEBHOOK_SECRET` is a value **we choose**, not the key secret. It must differ from `RAZORPAY_KEY_SECRET`, and the same string must be set both in the Razorpay webhook config and in `.env`; the service verifies the signature with it and rejects a mismatch.

## Grafana (public, two locks)

Grafana at `https://grafana.beyondbug.xyz` behind **two locks**: Caddy basic auth first, then Grafana's own login. Prometheus stays internal (`127.0.0.1` only). This is a server-only overlay; the main app's Caddy block is unchanged.

1. **DNS:** in Cloudflare add an `A` record `grafana` -> the Elastic IP `3.104.172.73`, **DNS only** (grey cloud, not proxied), so Caddy can get its own Let's Encrypt certificate.

2. **`.env`** on the server, the host name first:

```bash
echo "GRAFANA_HOST=grafana.beyondbug.xyz" >> .env
```

3. **Make the basic-auth hash** on the server (asks for the password twice, hidden; nothing is stored in the repo):

```bash
sudo docker run --rm -it caddy:2-alpine caddy hash-password
```

Store it with `read`/`printf`, not a double-quoted `echo`: a bcrypt hash contains `$`, which the shell would expand. Keep it single-quoted so compose does not expand it either. Run `read`, paste the hash, press Enter:

```bash
read -r H
printf "GRAFANA_BASIC_AUTH_HASH='%s'\n" "$H" >> .env
```

4. **Bring it up** with the four compose files, validating before you touch the running caddy:

```bash
G="sudo docker compose -f docker-compose.yml -f deploy/docker-compose.prod.yml -f monitoring.compose.yml -f deploy/docker-compose.grafana-public.yml"
$G run --rm --no-deps caddy caddy validate --config /etc/caddy/Caddyfile   # expect "Valid configuration"
$G up -d caddy grafana
```

The basic-auth user is `ops`; the password is the one you hashed. After it, Grafana shows its own login.

**Roll back:** drop the 4th `-f` file so the `import` glob matches nothing again, then restart caddy:

```bash
$C -f monitoring.compose.yml up -d
$C -f monitoring.compose.yml restart caddy
```

(The overlay is what mounts `caddy-grafana.caddy` into `/etc/caddy/conf.d/`; without it the import matches no files and Caddy serves only the main site.)
