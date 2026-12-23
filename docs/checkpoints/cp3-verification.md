# T-05: Checkpoint CP3 Verification Record

- **Date:** 2026-12-23 (`+05:30`)
- **Workspace:** `D:\CircleUp\circleup` (Windows 11 host, Docker Engine `29.9.2`)
- **Automated Live Verification Status:** **PASSED** across Docker Compose stack (`apisix`, `auth-service`, `group-service`, `postgres`, `redis`, `etcd`), APISIX `https://localhost:9443`, `cp1-smoke.mjs`, live `/api/admin/rules` change without restart, protected APIs, and Testcontainers (`139/139` passing, `0` skipped).
- **Physical Phone / Browser UI Check:** Remaining manual click-through checklist only (no screenshots requested).

---

## 1. Pre-Flight & Container Health

- `docker compose config --quiet` -> **PASS (`exit 0`)**
- `NODE_EXTRA_CA_CERTS="infra/certs/ca/ca.crt"` -> `https://localhost:9443/api/v1/auth/public-key` returned **`200 OK`**
- `docker compose ps`:

```text
NAME                       IMAGE                         COMMAND                  SERVICE         CREATED              STATUS                        PORTS
circleup-apisix-1          apache/apisix:3.9.1-debian    "/bin/bash /usr/loca…"   apisix          19 hours ago         Up 15 minutes                 0.0.0.0:9080->9080/tcp, [::]:9080->9080/tcp, 0.0.0.0:9443->9443/tcp, [::]:9443->9443/tcp
circleup-auth-service-1    circleup-auth-service         "java -jar /app/auth…"   auth-service    19 hours ago         Up 15 minutes (healthy)       8081/tcp, 9081/tcp
circleup-etcd-1            quay.io/coreos/etcd:v3.5.17   "/usr/local/bin/etcd"    etcd            19 hours ago         Up 15 minutes                 0.0.0.0:2379->2379/tcp, [::]:2379->2379/tcp
circleup-group-service-1   circleup-group-service        "java -jar /app/grou…"   group-service   About a minute ago   Up About a minute (healthy)   8087/tcp, 9087/tcp
circleup-postgres-1        postgres:16-alpine            "docker-entrypoint.s…"   postgres        19 hours ago         Up 15 minutes (healthy)       0.0.0.0:5432->5432/tcp, [::]:5432->5432/tcp
circleup-redis-1           redis:7-alpine                "docker-entrypoint.s…"   redis           19 hours ago         Up 15 minutes (healthy)       0.0.0.0:6379->6379/tcp, [::]:6379->6379/tcp
```

---

## 2. Automated Live & Integration Test Results

### A. CP1 End-to-End Gateway Smoke Test (`node infra/scripts/cp1-smoke.mjs`)

```text
[PASS] Step 1: registered User A and User B
[PASS] Step 2: logged in User A and User B
[PASS] Step 3: created group { groupId: 'feb4e9f1-4ea6-432e-93f8-1686aea89a16' }
[PASS] Step 4: created group invite { inviteId: '9d7ad1b4-f90f-4330-9bbf-8b1adc5ac6c6' }
[PASS] Step 5: accepted invite as User B
```

### B. Live Admin Rule Toggle Check (No `group-service` Restart) & Protected Endpoints

Executed end-to-end through APISIX `https://localhost:9443`:
1. **Live Rule Toggle (`PUT /api/admin/rules`):**
   - Verified non-admin User A calling `GET /api/admin/rules?scope=GLOBAL` received **`403 Forbidden`**.
   - As an `ADMIN` user (via `auth_db` role update + fresh `/api/v1/auth/login` JWT), read baseline `GLOBAL` rules (`maxGroupSize: 50`), created a 2-member group (`a346dd30-6c65-47cb-8752-50193369b3ab`), and updated `GLOBAL` `maxGroupSize` to **`2`**.
   - Verified `GET /api/rules/effective` reflected `maxGroupSize: 2` immediately and User C's invite acceptance was rejected immediately without restarting `group-service`: **`400 ApiError`** (`"Group has reached maximum size of 2"`).
   - Restored baseline `GLOBAL` `maxGroupSize: 50` via `PUT /api/admin/rules`; User C's retry of the same invite immediately succeeded (**`200 ACCEPTED`**, `members=3`).
2. **Members Endpoint (`GET /api/groups/{groupId}/members`):**
   - Unauthenticated caller: **`401`**
   - Group member: **`200`** (`2` members returned)
   - Non-member caller: **`403`**
   - Unknown group UUID: **`404`**
3. **Reports Endpoints (`/api/v1/reports`, `/api/v1/admin/reports`):**
   - Unauthenticated caller: **`401`**
   - User submit (`POST /api/v1/reports`): **`201`**; list my reports (`GET /api/v1/reports`): **`200`**
   - Non-admin on `GET /api/v1/admin/reports`: **`403`**
   - Admin list (`GET /api/v1/admin/reports?groupId=...`) & transition (`PATCH /api/v1/admin/reports/{id}` -> `IN_REVIEW`): **`200`**
4. **Notifications Endpoints (`/api/v1/notifications/**`):**
   - Unauthenticated caller: **`401`**
   - Authenticated `GET /api/v1/notifications`, `GET /api/v1/notifications/unread-count`, and `POST /api/v1/notifications/read-all`: **`200`**

### C. Group Service Maven + Testcontainers Suite (`mvn -pl services/group-service -B test`)

- **With Docker running (`GroupServiceIntegrationTest` executed against real PostgreSQL + Redis Testcontainers):**
  - **`Tests run: 139, Failures: 0, Errors: 0, Skipped: 0`** (`BUILD SUCCESS`, elapsed `01:12 min`).

---

## 3. Manual Laptop + Phone Browser Checklist (`360px`–`390px` Viewport)

| Step | Actor & Viewport | Flow | Backend / Automated Status | Phone + Laptop Manual Status |
|---|---|---|---|---|
| 1 | User A (Laptop desktop browser) | Accept dev CA at `https://localhost:9443/api/v1/auth/public-key` (or import `infra\certs\ca\ca.crt`), open Vite app (`npm --prefix frontend/web run dev:lan`), sign up / sign in | **PASS** (API verified; Vite build/lint/test pass) | Pending human click-through |
| 2 | User A (Laptop) | Create a group and `LINK` invite from Groups UI | **PASS** (`cp1-smoke.mjs` Steps 3–4 pass) | Pending human click-through |
| 3 | User B (Phone browser, `360px`–`390px`) | Open LAN HTTPS Vite URL, register/sign in, check mobile nav drawer & responsive forms | Build/lint/`109` web tests **PASS** | Pending physical phone check |
| 4 | User B (Phone browser, `360px`–`390px`) | Open `/invites/{token}`, preview & accept invite on narrow viewport | **PASS** (`cp1-smoke.mjs` Step 5 + `groupInvites.test.ts` pass) | Pending physical phone check |
| 5 | User A (Laptop) & User B (Phone) | Confirm live `/ws/notifications` bell badge updates without reload & Members tab shows User B | **PASS** (`/api/groups/{id}/members`, `/api/v1/notifications`, and WS/pubsub integration tests pass) | Pending human click-through |
| 6 | Admin (Laptop `/admin/rules`) | Update rule via Admin Portal Rules tab -> verify enforcement without restart -> restore rule | **PASS** (Live `PUT /api/admin/rules` toggle + immediate `400` enforcement verified) | Pending human click-through |
| 7 | Admin (Laptop `/admin/reports`, `/admin/groups`) | Submit report, review/resolve in Reports Queue, inspect/freeze/unfreeze group | **PASS** (`POST /api/v1/reports` + `/api/v1/admin/reports` live checks pass) | Pending human click-through |

---

## 4. Issues Found

- **Stale initial `group-service` image (resolved during verification):** On initial check (`17 hours ago`), `circleup-group-service-1` lacked the newly merged `/api/v1/reports` controller (`404 Not Found`). Rebuilding and recreating the container via `docker compose up -d --build --wait group-service` resolved the mismatch, and every endpoint passed cleanly afterwards.
- No regressions or blockers found in the rebuilt stack; all code/infra/proto files in git remain unmodified.
