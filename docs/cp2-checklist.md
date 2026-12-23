# T-04: Checkpoint CP2 (all services on real gRPC, one admin rule per service)

**Status: PASSED on branch `dev/person-d-t04` (2026-12-23): 21/21 checks through APISIX.** The same script against `main` before this branch: 11/20.

CP2 asks two things of all seven services:

1. **Real gRPC.** Services call each other over mutual TLS (mTLS) gRPC, not stubs, and the calls change what users see.
2. **One admin rule per service.** An admin changes a rule through the admin API, and the service enforces it straight away.

Everything is tested through the APISIX gateway (`https://localhost:9443`), the way the apps call it.

## How to Run CP2 Yourself

Do the one-time setup from the [CP1 checklist](cp1-checklist.md#how-to-run-cp1-yourself) first: `infra/certs/generate-certs.sh` and a `.env` copied from `.env.example`. Then, from the repository root (PowerShell):

```powershell
docker compose up -d --build
docker compose ps
```

Wait until all seven services show `(healthy)`. The first build takes several minutes.

```powershell
$env:NODE_EXTRA_CA_CERTS = "infra/certs/ca/ca.crt"
$env:GATEWAY_URL = "https://localhost:9443"
node infra/scripts/cp2-smoke.mjs
```

The last line should read `CP2 PASSED: 21/21 checks passed`. The script exits with code 1 if any check fails.

The script also runs `docker compose exec` for three things a user cannot do through the gateway:

- make an admin account (there is no admin sign-up; it sets `role = 'ADMIN'` in `auth_db`)
- read rows only the databases show (shares, albums and events of a deleted group)
- send forged identity headers from inside `circleup-net`

Each run uses a new org (`cp2-xxxxxx`) and sets every rule for that org only, so rules for other orgs and the global rules stay as they were. Run `docker compose down` when you are done.

## What the Script Checks

**Users:** owner A, member B, outsider C (in no group), and admin X, all in the run's org.

### Part 1: gRPC between services

| # | gRPC link (caller -> service, RPC) | How the script sees it |
|---|---|---|
| 1 | call -> group, `IsMember` | A starts a call: `201`. C starts one: `403`. |
| 2 | events -> group, `IsMember` | A creates an event: `201`. C lists the group's events: `403`. |
| 3 | events -> call, `StartCall` | "Call the group" on A's event starts a real call. |
| 4 | location -> group, `IsMember` | A starts a live share: `201`. C: `403`. |
| 5 | media -> group, `IsMember` (**new**) | A creates an album and B lists it: `201`, `200`. C lists albums: `403`. |
| 6 | expense -> group, `IsMember` (**new**) | A adds an expense and B reads balances: `201`, `200`. C reads balances: `403`. |
| 7 | (identity headers) | Another service sends forged `X-User-*` headers straight to media and expense, using its own valid certificate: `401` from both. |
| 8 | (client certificates) | A caller without a CircleUp client certificate cannot even connect to media or expense: the TLS handshake fails. |
| 9 | group -> location, `StopUserShares` (**new**) | B shares location, then leaves the group: B's share is ended. |
| 10 | group -> location, media, events: `StopUserShares`, `DeleteGroupMedia`, `CancelGroupEvents` | A deletes the group. Before: 1 active share, 1 album, 1 scheduled event. After: 0, 0, 0. |

### Part 2: one admin rule per service

All rules are set by admin X through APISIX, scoped `ORG` to the run's org. First, a non-admin trying to change a rule gets `403`.

| Service | Rule set | Result |
|---|---|---|
| auth | `registrationEnabled = false` | Sign-up in the org: `422` "New user registration is currently disabled". Sign-up in another org still works. |
| group | `maxGroupSize = 2` | C accepting an invite to A's 2-member group: `400` "Group has reached maximum size of 2". |
| location | `maxLiveShareDurationMinutes = 10` | 30-minute share: `422` "Duration must be between 1 and 10 minutes". 5-minute share: `201`. |
| media | `maxAlbumsPerGroup = 1` | Second album: `409` "Maximum albums per group (1) reached (R-MED-3)". |
| expense | `maxExpenseAmountCents = 1000` | 50.00 expense: `400` "Max allowed amount is 10.00 INR (R-EXP-2)". 5.00 expense: `201`. |
| call | `callsEnabled = false` | Starting a call: `403` "Calls are turned off". |
| events | `maxUpcomingEventsPerGroup = 1` | Second upcoming event: `409` "This group already has an upcoming event, the most allowed". |

Each rule check also matches the refusal message, so a request refused for another reason does not count as a pass.

## What Blocked CP2 on `main` and How It Was Fixed

The script against `main` (`7b3f533`): **11/20**. Every media, expense and location request through APISIX failed with `502`/`503`.

### Media and expense (Node.js, owner Person B)

- **Not reachable through APISIX (`502`).** APISIX calls every upstream over HTTPS, but both services served plain HTTP.
- **Identity headers believed from anyone.** Any container in `circleup-net` could send `X-User-Id` and act as any user. This is the problem CP1 fixed for the Java services.
- **No group membership check.** Any signed-in user could read or add albums, photos, expenses and balances of any group.
- **Plaintext gRPC servers.** Group Service's mTLS client could not call `MediaService.DeleteGroupMedia`, so deleting a group left its media behind.

Fixes (same code in both services, under `src/security/` and `src/grpc/groupClient.js`):

- **HTTPS.** With `CIRCLEUP_CERTS_DIR` set, the REST port serves HTTPS and only accepts clients with a CircleUp CA certificate (APISIX, and the Docker health check `src/healthcheck.js`). `X-User-*` headers count only from a connection that presented the APISIX certificate (`gatewayTrust.js`, matching `ApisixGatewayTrustVerifier`).
- **mTLS gRPC server.** A client certificate from the CircleUp CA is required.
- **Membership checks.** An mTLS client calls `GroupService.IsMember` on every group-scoped route. Non-members get `403`. If Group Service cannot answer, the route returns `503` and changes nothing. Platform admins can still delete or edit albums, photos and expenses (moderation), but cannot read another group's data.
- **Startup.** Without certificates the service refuses to start, unless `CIRCLEUP_INSECURE_DEV=true` is set for a laptop run.
- **Docker.** Compose mounts the certificates. The images now ship `group.proto`, and their health checks connect over HTTPS with the service's own certificate.

### Location (owner Person C)

- **Not started by Compose (`503`).** `location.compose.yml` was not included in the root `docker-compose.yml`, and it required `LOCATION_DB_PASSWORD` in `.env`, unlike every other service. It is now included, with the `init.sql` default `location_pass`.
- **`StopUserShares` was not implemented.** It returned `UNIMPLEMENTED`, so members who left or were removed kept sharing their location into the group, and shares outlived a deleted group. It now ends the active live shares and pins of one member, or of everyone in the group when the group is deleted.

## Test Results (2026-12-23)

| Check | Result |
|---|---|
| `node infra/scripts/cp2-smoke.mjs` against the full Compose stack | **PASS** (21/21) |
| The 20-check version of the script, `main` images for media and expense, location not started (as on `main`) | 11/20 |
| `npm test` in `services/media-service` | **PASS** (89/89, 22 new) |
| `npm test` in `services/expense-service` | **PASS** (66/66, 23 new) |
| `mvn -pl services/location-service -am test` (includes Testcontainers integration tests) | **PASS** (41/41) |
| `node --test infra/scripts/cp2-smoke.test.mjs infra/scripts/cp1-smoke.test.mjs` | **PASS** (6/6) |
| `python infra/apisix/validate_apisix.py` | **PASS** |

## Known Issues Outside CP2

| Issue | Owner |
|---|---|
| Group Service accepts an `ORG` rule with `maxGroupSize` below the inherited `minGroupSize` (for example `maxGroupSize = 1` while `minGroupSize` is 2). After that, every invite accept in that org fails with `400` "minGroupSize (2) must be <= maxGroupSize (1)". The `PUT` should check the merged effective rules. | Person A |
| Accepting an invite trusts `userAccountCreatedAt` from the request body for the minimum account age rule. Group Service could ask Auth Service instead (`AuthService.GetUser` over gRPC, which has no caller yet). | Person A, Person C |
| Expense Service does not check that `paidBy` and the `participants` of an expense are members of the group (Group Service `GetMemberIds`). | Person B |
| `ExpenseService` gRPC `HasUnsettledBalances`, `GetGroupBalanceSummary` and `CancelGroupExpenses` still return `UNIMPLEMENTED`. Nothing calls them yet, so deleting a group leaves its expenses. | Person B |
| CI (`.github/workflows/ci.yml`) runs `mvn test` and the web app only. The media and expense `npm test` suites never run in CI. | Team |
| There is no way to create the first admin account except editing `auth_db`. | Person C |
