# T-03: Checkpoint CP1 Checklist (via APISIX)

End-to-end onboarding flow tested through the APISIX gateway (not directly against service ports):

`register` -> `login` -> `create group` -> `invite` -> `accept`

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

## Resolved on `origin/main` (`41342db`)

- **A-10** (`#59`): invite endpoints merged (`POST /api/groups/{groupId}/invites`, preview, list, cancel).
- **A-11** (`#61`): invite accept/decline endpoints merged (`POST /api/invites/{tokenOrId}/accept`).
- **A-13** (`#63`): `GroupService` gRPC server with Redis member cache and mTLS merged.
- **A-17** (`#65`): `infra/compose/group.compose.yml` added and `/api/groups`, `/api/groups/*`, `/api/invites`, `/api/invites/*` added to `infra/apisix/routes/group.yaml` and `infra/apisix/apisix.yaml` (matching `GroupController` and `InviteController`).

## Remaining Notes for Live CP1 Run

1. **Dockerfiles / Compose includes:** `services/auth-service/Dockerfile` and `services/group-service/Dockerfile` are not on `main` yet, and `infra/compose/auth.compose.yml` + `infra/compose/group.compose.yml` are not yet included in root `docker-compose.yml`.
2. **Minimum account age rule (`GROUP_MIN_ACCOUNT_AGE=PT24H`):** `group-service` defaults to requiring accounts to be at least 24 hours old before accepting an invite. For a back-to-back CP1 run with a fresh user, start `group-service` with `GROUP_MIN_ACCOUNT_AGE=PT0S` (or set `USER_B_ACCOUNT_CREATED_AT` to an older timestamp for test purposes).
3. **Accept invite header note:** `InviteController.acceptInvite` requires `userAccountCreatedAt` in the body or the `X-User-Created-At` header. APISIX `forward-auth` currently forwards `X-User-Id`, `X-User-Role`, `X-User-Region`, and `X-User-Org` (not `X-User-Created-At`), so the smoke-test script sends `userAccountCreatedAt` in the JSON body.

## How to Run

```powershell
# Run unit tests for the CP1 smoke-test script (no Docker needed)
node --test infra/scripts/cp1-smoke.test.mjs

# Validate APISIX route configuration
python infra/apisix/validate_apisix.py

# Run live CP1 check once Docker Desktop, APISIX, auth-service, and group-service are up
$env:GATEWAY_URL = "http://127.0.0.1:9080"
# Optional when group-service keeps default GROUP_MIN_ACCOUNT_AGE=PT24H:
# $env:USER_B_ACCOUNT_CREATED_AT = "2026-12-18T00:00:00Z"
node infra/scripts/cp1-smoke.mjs
```

## Run Status (2026-12-21)

- `node --test infra/scripts/cp1-smoke.test.mjs`: **passed** (3/3 tests against local mock gateway).
- `python infra/apisix/validate_apisix.py`: **passed** (`7 HTTPS upstreams, 23 routes, and 42 simulated routing/security cases`).
- Live APISIX run: **pending** (Docker Desktop is stopped locally, and `auth-service`/`group-service` Dockerfiles + root Compose includes are not on `main` yet).

