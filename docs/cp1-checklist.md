# T-03: Checkpoint CP1 (via APISIX)

**Status: PASSED on `main` @ `eebcda5` (2026-12-22).** All 5 steps pass through the APISIX gateway.

The CP1 flow, tested end to end through APISIX (`https://localhost:9443`), never directly against service ports:

`register` -> `login` -> `create group` -> `invite` -> `accept`

## How to Run CP1 Yourself

Run from the repository root on an up-to-date `main`. Commands are PowerShell unless marked.

**1. Get the latest code**

```powershell
git switch main
git pull
```

**2. One-time setup**

Generate the dev certificates (Git Bash or WSL):

```bash
cd infra/certs
./generate-certs.sh
```

Create your `.env`. The defaults in `.env.example` already contain everything CP1 needs (`AUTH_DB_PASSWORD`, `AUTH_JWT_ALLOW_EPHEMERAL_KEYS=true`, `GROUP_MIN_ACCOUNT_AGE=PT0S`):

```powershell
Copy-Item .env.example .env
```

If you already had a `.env`, add those three lines from `.env.example` to it.

**3. Start the backend** (Docker Desktop must be running)

```powershell
docker compose up -d --build apisix auth-service group-service
docker compose ps
```

Wait until `auth-service` and `group-service` show `(healthy)`. The first build takes a few minutes.

**4. Run the CP1 check**

```powershell
$env:NODE_EXTRA_CA_CERTS = "infra/certs/ca/ca.crt"
$env:GATEWAY_URL = "https://localhost:9443"
node infra/scripts/cp1-smoke.mjs
```

Expected output:

```text
[PASS] Step 1: registered User A and User B
[PASS] Step 2: logged in User A and User B
[PASS] Step 3: created group { groupId: '...' }
[PASS] Step 4: created group invite { inviteId: '...' }
[PASS] Step 5: accepted invite as User B
```

**5. Stop when done**

```powershell
docker compose down
```

Add `-v` to also delete the local database.

### Using the web app against this backend

1. Open <https://localhost:9443/api/v1/auth/public-key> once in your browser. It shows "Your connection is not private" because the certificate comes from our own dev CA. Click **Advanced** > **Proceed to localhost**. Until you do this, the browser blocks every call from the web app and sign-up shows "Cannot reach the CircleUp API gateway".
   - To skip this permanently on your own machine, trust the dev CA for your Windows user: `Import-Certificate -FilePath infra\certs\ca\ca.crt -CertStoreLocation Cert:\CurrentUser\Root`, then restart the browser.
2. Start the web app: `cd frontend/web`, `npm install`, `npm run dev`, then open the address it prints (usually <http://localhost:5173>).

### Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `failed to connect to the docker API` | Docker Desktop is not running. Start it and wait until it says it is running. |
| `Set AUTH_DB_PASSWORD in .env` | `.env` is missing or old. Copy `.env.example` to `.env` again (step 2). |
| `fetch failed` or a certificate error from the script | `NODE_EXTRA_CA_CERTS` is not set in this PowerShell window (step 4). |
| Step 3 returns `401` | Old code. Pull `main`: group-service must include #120. |
| Step 5 fails with an account-age error | `GROUP_MIN_ACCOUNT_AGE=PT0S` is missing from `.env`. Add it and run `docker compose up -d group-service`. |
| Script requests to `http://...:9080` fail | Port 9080 only redirects to HTTPS, and a redirected `POST` becomes a `GET`. Use `https://localhost:9443`. |
| Image build times out pulling from Docker Hub | Network hiccup. Run the same command again. |

## Steps and Expected Contracts

| Step | Actor | Method & Path (via APISIX) | Request Body | Expected Status |
|---|---|---|---|---|
| 1a | User A | `POST /api/v1/auth/register` | `{ name, email, phone, password, dateOfBirth, region, orgId }` | `201 Created` (returns `accessToken`, `user.id`, `user.createdAt`) |
| 1b | User B | `POST /api/v1/auth/register` | `{ name, email, phone, password, dateOfBirth, region, orgId }` | `201 Created` (returns `accessToken`, `user.id`, `user.createdAt`) |
| 2a | User A | `POST /api/v1/auth/login` | `{ email, password }` | `200 OK` (returns `accessToken`, `user`) |
| 2b | User B | `POST /api/v1/auth/login` | `{ email, password }` | `200 OK` (returns `accessToken`, `user`) |
| 3 | User A | `POST /api/groups` | `{ name, description }` + `Authorization: Bearer <tokenA>` | `201 Created` (returns `id`) |
| 4 | User A | `POST /api/groups/{groupId}/invites` | `{ channel: "LINK" }` + `Authorization: Bearer <tokenA>` | `201 Created` (returns `token`, `id`, `status: "PENDING"`) |
| 5 | User B | `POST /api/invites/{token}/accept` | `{ userAccountCreatedAt: "<userB.createdAt>" }` + `Authorization: Bearer <tokenB>` | `200 OK` (returns `status: "ACCEPTED"`) |

`InviteController.acceptInvite` needs `userAccountCreatedAt` in the body or an `X-User-Created-At` header. APISIX forwards only `X-User-Id`, `X-User-Role`, `X-User-Region` and `X-User-Org`, so the script sends `userAccountCreatedAt` in the body.

## What Blocked CP1 and How It Was Fixed

The first live run (2026-12-22, `main` @ `00a6f6c`) failed at Step 3 with `401` from group-service.

- **Cause:** APISIX `forward-auth` checked the login token and forwarded the request with `X-User-*` identity headers, but group-service built `GatewayHeaderFilter` with `GatewayTrustVerifier.FAIL_CLOSED`, which rejects every request carrying those headers. The service had no way to tell headers added by APISIX from headers forged by a caller who reached the service directly.
- **#116 (Person C):** APISIX presents its own certificate (`infra/certs/apisix/apisix.crt`) to every HTTPS upstream, and `ApisixGatewayTrustVerifier` in `libs/common` accepts identity headers only from a TLS connection that presents that certificate. Auth-service switched to it.
- **#120 (Person A):** group-service switched to `ApisixGatewayTrustVerifier`, serves HTTPS with `client-auth: want`, gained a Dockerfile, and `auth` + `group` compose files were included in the root `docker-compose.yml` with the APISIX HTTPS setup.

## Run Results (2026-12-22, `main` @ `eebcda5`)

Run with the root `docker-compose.yml` exactly as in "How to Run CP1 Yourself".

| Check | Result |
|---|---|
| `node infra/scripts/cp1-smoke.mjs` (steps 1-5) | **PASS** |
| Forged `X-User-*` headers sent straight to group-service (no APISIX certificate) | `401` (rejected, as expected) |
| Forged `X-User-*` headers sent through APISIX without a token | `401` (rejected, as expected) |
| `node --test infra/scripts/cp1-smoke.test.mjs` | **PASS** (3/3) |
| `python infra/apisix/validate_apisix.py` | **PASS** |

## Known Issue Outside CP1

Opening a group in the web app shows "Could not load group". The page calls `GET /api/groups/{groupId}/members`, which group-service does not have yet, and the shared `GlobalExceptionHandler` returns `500` instead of `404` for unknown URLs. This does not affect the CP1 flow. Owner: Person A.
