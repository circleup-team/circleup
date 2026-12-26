# T-05: Checkpoint CP3 Verification Record

CP3 needs the full demo on two devices: under-age sign-up refused, group and invite, live location, photos, expense split, event and RSVP, group call, and an admin rule change. Run 1 (23 Dec) checked Auth and Group only. **Run 2 (24 Dec, below) runs the whole flow.** It found two bugs that stopped the demo; both are fixed in open PRs.

## Run 2: full demo flow, laptop + phone-sized browser (2026-12-24)

- **Result:** **PASSED 11/11** on `main` at `ddf74db` plus #190 (photos) and #191 (notifications). Without #190, photo upload fails on every device (see Issues). Rerun later the same day after the script moved from puppeteer-core to playwright-core (web app from `main` at `2f453f9`, same containers): **PASSED 11/11** again.
- **CP2 on the same build:** `node infra/scripts/cp2-smoke.mjs` **PASSED 21/21**. CP2 has been on `main` since #151; `dev/person-d-t04` has nothing that `main` lacks.
- **Stack:** `docker compose up -d --build` from the repo root (13 containers, all healthy), Docker Engine 29.10.2, APISIX `https://localhost:9443`, web app `npm run dev:lan` at `https://localhost:5173`.
- **Devices:** two separate Chrome contexts on the laptop (installed Chrome driven by `playwright-core`, which has no npm dependencies), run by [`tests/e2e/cp3/cp3-demo.mjs`](../../tests/e2e/cp3/cp3-demo.mjs):
  - **Laptop**: 1366×820. Arjun (group owner), plus a separate admin window.
  - **Phone**: 390×844, touch, Android Chrome user agent, deviceScaleFactor 2. Riya (member).
  - Both use fake camera and microphone devices for the call and a set GPS position for the map.
- **Not yet done:** a run on a **physical phone** over Wi-Fi (`https://<laptop-ip>:5173`). The phone here is emulated in Chrome on the laptop, so it does not prove phone Wi-Fi, iOS Safari, real GPS or a real camera. The checklist in section 3 of Run 1 still applies for that; tick it on demo rehearsal.

| # | Step (device) | Result | Evidence |
|---|---|---|---|
| 1 | Born 2016 (age 10, minimum 13) tries to sign up (phone) | **PASS**: refused, *"Your age does not meet the registration age requirement for your region or organization."*, stays on `/register` | [01](cp3-screens/01-phone-underage-refused.png) |
| 2 | Arjun (laptop) and Riya (phone) sign up as adults in a new org | **PASS** | |
| 3 | Arjun creates "Goa Trip" and a shareable invite link (laptop) | **PASS** | [02](cp3-screens/02-laptop-invite-link.png) |
| 4 | Riya opens the link and accepts (phone); laptop Members tab shows 2 | **PASS** (Riya appears by user ID, not name; see Issues) | [03](cp3-screens/03-phone-joined.png), [04](cp3-screens/04-laptop-members.png) |
| 5 | Arjun starts sharing live location (laptop); his marker appears on Riya's map (phone) and moves when he moves | **PASS**: marker moved about 1.1 s after the laptop position changed | [05](cp3-screens/05-laptop-map-sharing.png), [06](cp3-screens/06-phone-map-marker.png) |
| 6 | Riya creates an album and uploads with **Choose photo** (phone; **Take photo** has `capture=environment`); Arjun sees the thumbnail (laptop) | **PASS with #190** | [07](cp3-screens/07-phone-photo-uploaded.png), [08](cp3-screens/08-laptop-photo-seen.png) |
| 7 | Arjun adds ₹3,000 dinner split equally (laptop); Riya sees *"You · Owes ₹1,500.00"*, taps **Settle up**, **Record payment** (phone) | **PASS**: then *"No outstanding payments"* | [09](cp3-screens/09-laptop-expense-added.png), [10](cp3-screens/10-phone-balance.png), [11](cp3-screens/11-phone-settled.png) |
| 8 | Arjun creates "Sunset at Vagator" for tomorrow (laptop); Riya answers **Going** (phone) | **PASS**: laptop shows 2 going (organiser + Riya) | [12](cp3-screens/12-phone-rsvp.png) |
| 9 | Arjun starts an audio call (laptop); Riya gets the incoming-call screen and accepts (phone) | **PASS**: both in the LiveKit room, 2 tiles on each device | [13](cp3-screens/13-phone-incoming.png), [14](cp3-screens/14-laptop-call.png), [15](cp3-screens/15-phone-call.png) |
| 10 | Admin (laptop) opens **Expense Rules** (B-18, lists 8 stored rows) and **Media Rules**, sets ORG max file size (R-MED-2) to 1 MB; Riya uploads a 4.5 MB photo (phone) | **PASS**: refused at once, *"File size exceeds the maximum allowed size of 1 MB (R-MED-2)"*; after the admin raises it to 10 MB the same upload succeeds. No restart. | [16](cp3-screens/16-admin-laptop-expense-rules-tab.png), [17](cp3-screens/17-admin-laptop-media-rule-saved.png), [18](cp3-screens/18-phone-big-refused.png), [19](cp3-screens/19-phone-big-allowed.png) |
| 11 | Notification bell list and unread count load on all three windows | **PASS with #191**: no failed `/notifications` request | |

Also checked on the same stack (B-13, #183): a settlement sent twice with the same `Idempotency-Key` returns `201`, then `200` with the same id; the same key with a different amount returns `409`. Receipts are cached under `circleup:expense:settlements:*` in Redis.

### How to run it again

```powershell
docker compose up -d --build                      # repo root
npm --prefix frontend/web run dev:lan             # separate terminal
node infra/scripts/cp2-smoke.mjs                  # with NODE_EXTRA_CA_CERTS=infra/certs/ca/ca.crt
cd tests/e2e/cp3; npm install
$env:NODE_EXTRA_CA_CERTS = "../../../infra/certs/ca/ca.crt"; node cp3-demo.mjs
```

The admin step runs `docker compose exec` in the repo root. If the script runs from another checkout, set `COMPOSE_DIR` to the folder that holds the stack's `.env`.

Screenshots, `run.log` and `results.json` are written to `tests/e2e/cp3/out/` (ignored by Git). Each run uses a new org (`cp3-<random>`), so the admin rule does not affect other users.

### Issues found in Run 2

1. **Photo upload failed in every browser (fixed in #190).** Media Service returned presigned URLs for its internal endpoint `http://minio:9000/...`. A phone cannot resolve `minio`, and an HTTPS page may not call plain HTTP (Chrome: *Mixed Content ... insecure XMLHttpRequest endpoint 'http://minio:9000/...'*). Thumbnails and downloads had the same problem. Unit and integration tests call MinIO from Node, so they never hit it. #190 returns same-origin `/circleup-media/...` URLs (`MINIO_PUBLIC_URL=/`), and APISIX and the Vite proxy forward them to MinIO with the signed Host.
2. **Notification bell got 404 on every page (fixed in #191).** The web client called `/api/notifications`, but APISIX routes only `/api/v1/notifications`. The list, unread count and mark-as-read never loaded; only WebSocket pushes reached the bell.
3. **Other members appear as user IDs, not names (open, Group/Person A).** Members tab, expense lines ("Paid by 2a0ee476-..."), balances, RSVP list ("Member 0835b734") and call tiles show IDs. The members API (`GET /api/groups/{id}/members`) returns no `displayName`; the web app already shows one if present. Fix: Group Service fills it from Auth `GetUsersByIds` over gRPC.
4. **Admin rule tabs cannot save an override with every field blank** ("Nothing to save. Set at least one rule."). This is by design, so to undo an override the admin sets the value back (Run 2 raised R-MED-2 to 10 MB). There is no delete-override button.
5. The first browser load after `vite.config.ts` changes can show a blank page until the dev server is restarted. This is a local dev annoyance, not a product bug.
6. **Live-location WebSocket is refused (403) through `dev:lan` (open, Location/Person C).** The Vite proxy rewrites `Origin` to the gateway origin `https://localhost:9443` (so a phone's LAN origin passes the CORS check), but Location Service only accepts `LOCATION_WS_ORIGINS`, which defaults to `http(s)://localhost:5173`. The same handshake sent straight to APISIX with `Origin: https://localhost:5173` gets `101`. The map still updates because the web app falls back to polling `GET /groups/{id}/location`, so step 5 passes, but at polling speed rather than push. Fix: add `https://localhost:9443` to the default, or accept `localhost` origin patterns as Group Service's notification socket does.
7. **First location calls after Location Service restarts return 503 (open, Location/Person C).** Right after a restart, `GET /api/v1/groups/{id}/location` took 2.2–3.4 s and returned `503`, most likely because the first gRPC membership call to Group Service exceeds its 2 s deadline while the mTLS channel warms up. The map then shows *"Location service is unavailable"* until the user retries. Later calls take about 0.3 s. Fix: warm the gRPC channel at startup, or allow a longer deadline on the first call.

---

## Run 1: Auth + Group (2026-12-23)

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
