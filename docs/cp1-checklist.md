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
| 3 | User A | `POST /api/v1/groups` | `{ name, description }` + `Authorization: Bearer <tokenA>` | `201 Created` (returns `id`) |
| 4 | User A | `POST /api/v1/groups/{groupId}/invites` | `{ channel: "LINK" }` + `Authorization: Bearer <tokenA>` | `201 Created` (returns `token`, `id`, `status: "PENDING"`) |
| 5 | User B | `POST /api/v1/invites/{token}/accept` | `{ userAccountCreatedAt: "<userB.createdAt>" }` + `Authorization: Bearer <tokenB>` | `200 OK` (returns `status: "ACCEPTED"`) |

## Current Blockers on `origin/main` (`3660ea2`)

1. **Unmerged teammate branches:**
   - Invite endpoints (`POST /api/groups/{groupId}/invites`) are on `origin/feat/a-10-invites`.
   - Accept/decline endpoints (`POST /api/invites/{tokenOrId}/accept`) are on `origin/feat/a-11-invite-accept-decline`.
2. **Missing Compose file:**
   - `infra/compose/group.compose.yml` is not present on `main` yet (needed to run `group-service` behind APISIX via Compose).
3. **Gateway vs service path mismatch (real CP1 finding):**
   - `infra/apisix/routes/group.yaml` matches `/api/v1/groups`, `/api/v1/groups/*`, and `/api/v1/invites/*` with **no** `proxy-rewrite` plugin.
   - `GroupController` and `InviteController` listen on `/api/groups` and `/api/invites/*` (without `/v1/`).
   - Either add `proxy-rewrite` in `group.yaml` or add the `/v1` prefix to `group-service` controllers before running live CP1.
4. **Accept invite header note:**
   - `InviteController.acceptInvite` requires either `userAccountCreatedAt` in the request body or the `X-User-Created-At` header.
   - APISIX `forward-auth` currently forwards `X-User-Id`, `X-User-Role`, `X-User-Region`, and `X-User-Org` (not `X-User-Created-At`), so the smoke-test script sends `userAccountCreatedAt` in the JSON body from User B's auth response.

## How to Run

```powershell
# Run unit tests for the CP1 smoke-test script (no Docker needed)
node --test infra/scripts/cp1-smoke.test.mjs

# Run live CP1 check once Docker Desktop, APISIX, auth-service, and group-service are up
$env:GATEWAY_URL = "http://127.0.0.1:9080"
node infra/scripts/cp1-smoke.mjs
```

## Run Status (2026-12-21)

- `node --test infra/scripts/cp1-smoke.test.mjs`: **passed** (2/2 tests against local mock gateway).
- Live APISIX run: **blocked** (Docker Desktop was not running locally, and `origin/main` is still missing `infra/compose/group.compose.yml`, `A-10`, `A-11`, and the `/api/v1` vs `/api` path alignment).

