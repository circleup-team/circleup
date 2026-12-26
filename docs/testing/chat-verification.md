# Chat Verification Report (`TC-CHAT-01` to `TC-CHAT-07`)

- **Date:** 2026-12-25 (`+05:30`)
- **Branch:** `test/tc-chat-01-to-07-verification` (branched from `main` at `aa7b9af`)
- **Repository:** `circleup` (`D:\CircleUp\circleup`)
- **Docker Stack Running:** **Yes** (all 15 containers running; all healthchecked services healthy, `https://localhost:9443` reachable with `NODE_EXTRA_CA_CERTS=infra/certs/ca/ca.crt`).
- **Local Cert Prerequisites:** `infra/certs/ca/ca.crt` and `infra/certs/chat-service/` are present (along with all other service cert directories).
- **Important Container Skew Note:** `circleup-chat-service-1` (`2026-12-25 14:51:18 +0530`) and `circleup-group-service-1` (`2026-12-25 16:15:11 +0530`) were built **before** `main` (`aa7b9af` / `#249` `ceabad4`, `2026-12-25 18:08:46 +0530`). Live `chat_db` has Flyway `V1`–`V3` applied (not `V4__polls.sql` / `V5__forward_edit_pin.sql`). See Issue 2 below.

---

## 1. Discovered Chat Surface

- **Owner:** `@person-d` (`Tharun Adith`, tasks D-18, D-20, D-22); polls/forward/edit/pin merged on `main` (`#249` / `ceabad4`).
- **REST Endpoints** (`MessageController`, `ChatReadController`, `ChatRulesController`, `PollController`, `ReactionController`, `PresenceController`, routed via [infra/apisix/routes/chat.yaml](../../infra/apisix/routes/chat.yaml)):
  - `POST /api/v1/groups/{groupId}/messages` (`201` created, `200` idempotent retry on `clientMessageId`; also aliased at `/api/chat/groups/{groupId}/messages`)
  - `GET /api/v1/groups/{groupId}/messages?before=&limit=` (`limit` 1..100, default 50; oldest-first page with `hasMore`, `nextBefore`)
  - `GET /api/v1/groups/{groupId}/messages/search?q=&before=&limit=`
  - `PATCH /api/v1/groups/{groupId}/messages/{messageId}` (sender edit, `V5`)
  - `POST` / `DELETE /api/v1/groups/{groupId}/messages/{messageId}/pin` and `GET /api/v1/groups/{groupId}/pinned` (`V5`)
  - `POST /api/v1/groups/{groupId}/messages/{messageId}/forward` (`V5`)
  - `DELETE /api/v1/groups/{groupId}/messages/{messageId}` (`TEXT` sender only; retains row with `deleted=true`, `body=null`)
  - `GET /api/v1/groups/{groupId}/messages/unread`, `PUT /api/v1/groups/{groupId}/messages/read`, `GET /api/v1/groups/{groupId}/messages/reads`
  - `POST /api/v1/groups/{groupId}/polls`, `POST` / `DELETE /api/v1/groups/{groupId}/polls/{messageId}/vote` (`V4`)
  - `PUT` / `DELETE /api/v1/groups/{groupId}/messages/{messageId}/reaction`
  - `GET /api/v1/groups/{groupId}/presence`
  - `GET /api/v1/chat/rules/effective`
  - `GET /api/v1/admin/chat/rules` and `PUT /api/v1/admin/chat/rules/{scope}/{scopeId}` (`GLOBAL/GLOBAL`, `REGION/{region}`, `ORG/{orgId}`)
- **WebSocket:** `/ws/chat?token=<accessToken>` (APISIX route `chat-websocket`; frames `SUBSCRIBE`, `UNSUBSCRIBE`, `PING` → `SUBSCRIBED`, `UNSUBSCRIBED`, `PONG`, `MESSAGE`, `DELETED`, `ERROR`, plus poll/edit/pin/reaction/typing/read events; Redis Pub/Sub channel `circleup:chat`).
- **gRPC (`proto/src/main/proto/chat.proto`, port `9088` mTLS):** `ChatService.GetRules`, `ChatService.PostSystemMessage` (called by `CallChatAnnouncer` in `services/call-service`).
- **Admin Chat Rule Switch (`R-CHAT-1`):** `chatEnabled` (`boolean`, `rules.chat_enabled`, defaults: `chat_enabled=TRUE`, `max_message_length=2000`, `max_messages_per_minute=30`).
- **Frontend UI:** `frontend/web/src/features/chat/` (`GroupChatPanel.tsx`, `CreatePollModal.tsx`, `ForwardMessageModal.tsx`, `ChatSearch.tsx`, `chatClient.ts`, `chatLogic.ts`, `chatSocket.ts`), `frontend/web/src/features/groups/GroupHomePage.tsx` (`Chat` tab + unread badge polling), `frontend/web/src/features/notifications/NotificationBell.tsx` + `notificationTarget.ts`.

---

## 2. Automated & Live Verification Summary

| Command | Scope | Run | Pass | Fail | Errors | Skipped | Status |
|---|---|---:|---:|---:|---:|---:|---|
| `mvn -f pom.xml -pl services/chat-service,services/call-service -B -fae test "-Dsurefire.failIfNoSpecifiedTests=false" "-Dtest=com.circleup.chat.**,CallChatAnnouncerTest"` | `call-service` (`CallChatAnnouncerTest`) | 4 | 4 | 0 | 0 | 0 | **PASS** |
| Same Maven command | `chat-service` unit, MockMvc, gRPC & **all Testcontainers integration tests** (`ChatReadControllerTest` 4, `ChatRulesControllerTest` 4, `MessageActionsControllerTest` 3, `MessageControllerTest` 15, `PollControllerTest` 4, `ChatGrpcServiceTest` 5, `ChatFeaturesIntegrationTest` 11, `ChatGrpcMtlsIntegrationTest` 2, `ChatIntegrationTest` 8, `ChatLiveIntegrationTest` 7, `PollIntegrationTest` 1, `ChatReadServiceTest` 1, `MessageActionsServiceTest` 4, `MessageServiceTest` 21, `PollServiceTest` 6, `PresenceControllerTest` 2) | 98 | 98 | 0 | 0 | 0 | **PASS** |
| `node --test --test-name-pattern="TC-CHAT" tests/chat.test.ts tests/chatReactComponents.test.ts` (`frontend/web`) | Web `TC-CHAT-01`..`04`, `06`, `07` | 18 | 18 | 0 | 0 | 0 | **PASS** |
| `node --test tests/chat.test.ts tests/chatDisplay.test.ts tests/chatFeatures.test.ts tests/chatFeaturesView.test.ts tests/chatReactComponents.test.ts` (`frontend/web`) | All Web chat tests (incl. polls, edit, pin, forward, search, presence, reactions) | 43 | 43 | 0 | 0 | 0 | **PASS** |
| `npm test` (`frontend/web`) | Full `frontend/web` test suite | 198 | 198 | 0 | 0 | 0 | **PASS** |
| `npm run build` (`frontend/web`) | `tsc -b && vite build` (`207` modules) | — | — | — | — | — | **PASS** |
| `npm run lint` (`frontend/web`) | `oxlint` (`195` files; `2` pre-existing warnings in payments, `0` errors) | — | — | — | — | — | **PASS** |
| `python infra/apisix/build-apisix-yaml.py --check` & `validate_apisix.py` | APISIX YAML sync + 9 HTTPS upstreams + MinIO, 33 routes, 100 cases | — | — | — | — | — | **PASS** |
| `NODE_EXTRA_CA_CERTS=infra/certs/ca/ca.crt node infra/scripts/d20-chat-smoke.mjs` | Live 9-check gateway + `/ws/chat` + away notification + unread + delete + call `SYSTEM` | 9 | 9 | 0 | 0 | 0 | **PASS** |
| Live extra probe (`chat-live-extra.mjs`, scratch script against `https://localhost:9443`, org `chat-ver-d64514`) | Paging/isolation, `clientMessageId` retry, `UNSUBSCRIBE`, monotonic read, `chatEnabled=false` toggle + restore, `R-CHAT-2` emoji count, `R-CHAT-3` 429 rate limit, `audit_log` = `3` rows | 7 | 7* | 0 | 0 | 0 | **PASS** |

*\*Initial script run failed on a wrong column name in the script's SQL query (`scope_id` instead of `target_scope_id`) after all HTTP/WS assertions already passed; querying `audit_log WHERE target_scope_id = 'chat-ver-d64514'` directly returned `3` rows (disable, tight rule test, restore). Org rule was restored to `{"chatEnabled":true,"maxMessageLength":2000,"maxMessagesPerMinute":30}`.*

---

## 3. Case-by-Case Verification Matrix

| Item | Automated Check | Manual Check | Status | Notes |
|---|---|---|---|---|
| `TC-CHAT-01` (Send, oldest-first paginated history, 403 non-member, group isolation) | **PASS** — `MessageServiceTest`, `MessageControllerTest`, `ChatIntegrationTest` (Testcontainers), web tests, live probe (`page1=[msg-2,msg-3]`, `page2=[msg-1]`, outsider `403`, other group isolated) | Open group Chat tab in browser as member/non-member | **PASS** | Verified end-to-end against running APISIX + Postgres. |
| `TC-CHAT-02` (`R-CHAT-1`..`3`, emoji codepoints, 429 rate limit, scope precedence, audit log, admin form bounds) | **PASS** — `MessageServiceTest`, `ChatRulesControllerTest`, `ChatIntegrationTest`, web tests, live probe (`chatEnabled=false` → `403 "Chat is turned off"`, reads `200`, `3` emoji `201`, `4` emoji `400`, 3rd msg/min `429`, `audit_log` = `3` rows) | Edit/toggle in `/admin/chat-rules` UI | **PASS** | Live `ORG` rule applied immediately with no restart and restored cleanly. |
| `TC-CHAT-03` (Idempotent retry via `clientMessageId`, deduped live echo) | **PASS** — `MessageServiceTest`, `MessageControllerTest`, `ChatIntegrationTest`, web `chat.test.ts`, live probe (`201` then `200`, same `messageId`) | Optional browser network throttle retry | **PASS** | Verified both in Testcontainers concurrency suite and live through APISIX. |
| `TC-CHAT-04` (Live `/ws/chat` via Redis pub/sub, auth, `UNSUBSCRIBE`, reconnect + reload) | **PASS** — `ChatLiveIntegrationTest`, web `ChatSocket` tests, `validate_apisix.py`, `d20-chat-smoke.mjs` (live delivery, outsider refused, missing token refused, `PING`/`PONG`), live probe (`UNSUBSCRIBE` stopped delivery) | Two-browser visual click-through (laptop + phone) | **PASS** (Manual click-through pending) | Redis Pub/Sub and APISIX WS verified live. |
| `TC-CHAT-05` (`CHAT_MESSAGE` away notification quiet period & reset on read/close) | **PASS** — `MessageServiceTest`, `ChatLiveIntegrationTest`, `d20-chat-smoke.mjs` (away Meera notified once across 2 messages; open Ravi notified 0 times) | Click header bell item to verify `/groups/{id}/chat` deep-link | **PASS** | Previously reported `NotificationBell` routing bug is **fixed** on `main` (`notificationTarget.ts`). |
| `TC-CHAT-06` (Unread count incl. `SYSTEM`, excl. deleted/own, monotonic read position, `99+` badge) | **PASS** — `ChatReadControllerTest`, `ChatLiveIntegrationTest`, web `chat.test.ts`, `d20-chat-smoke.mjs` (2 unread → 0 after mark read), live probe (marking older message read kept unread at `0`) | Confirm badge update & clear in UI (`30_000` ms poll on inactive tab) | **PASS** (Manual click-through pending) | Monotonic read cursor verified live. |
| `TC-CHAT-07` (Sender-only delete, placeholder row, live `DELETED`, Call `SYSTEM` messages) | **PASS** — `MessageServiceTest`, `MessageControllerTest`, `ChatGrpcServiceTest`, `CallChatAnnouncerTest`, `ChatLiveIntegrationTest`, web tests, `d20-chat-smoke.mjs` (non-sender `403`, sender `200`, live `DELETED`, `"Audio call started"` & `"The group call has ended"`) | Confirm deleted placeholder & call lines visually in two browsers | **PASS** | Verified end-to-end across `call-service` → `chat-service` mTLS gRPC → `/ws/chat`. |
| **Live Chat in Two Browsers** | **PASS** via `d20-chat-smoke.mjs` (2 concurrent WS/REST actors through APISIX) | **Needs Manual Click-Through** (User A laptop + User B phone at 360–390px exchanging & deleting messages live) | **PENDING MANUAL** | Previously reported `/groups/:id` → `/groups/:id/chat` tab-switch bug is **fixed** on `main` (`GroupHomePage.tsx` `tabAfterRouteChange`). |
| **Unread Badge** | **PASS** at API/unit level (`d20-chat-smoke.mjs` + `chat.test.ts` + `ChatReadControllerTest`) | **Needs Manual Click-Through** (User B stays on `Overview`, sees badge increment after poll, clears on opening `Chat`) | **PENDING MANUAL** | `NotificationBell` now routes `CHAT_MESSAGE` items straight to `/groups/{id}/chat`. |
| **Admin Switch Off (`R-CHAT-1`)** | **PASS** via live API (`chatEnabled=false` → `403 "Chat is turned off"`, reads `200`, restored to `true`) | **Needs Manual Click-Through** (flip in `/admin/chat-rules` while Chat tab is open; test both send and edit flows) | **PASS / BUG #1 FOUND** | `send()` calls `refreshRules()` on `403`, and window `focus` refreshes rules, **but `edit()` does not** (Issue #1). |

---

## 4. Previously Logged Dec 24 Issues — Current Status

- **FIXED:** `NotificationBell` routing `CHAT_MESSAGE` to Overview → now calls `resolveNotificationTarget()` in [notificationTarget.ts](../../frontend/web/src/features/notifications/notificationTarget.ts), returning `/groups/{groupId}/chat`.
- **FIXED:** Navigating `/groups/:groupId` → `/groups/:groupId/chat` staying on Overview → [GroupHomePage.tsx](../../frontend/web/src/features/groups/GroupHomePage.tsx) now tracks `routeTab` and applies `tabAfterRouteChange(initialTab, activeTab)`.
- **FIXED:** Open `GroupChatPanel` staying editable after a `403` on send → [GroupChatPanel.tsx](../../frontend/web/src/features/chat/GroupChatPanel.tsx#L1072) now calls `await refreshRules()` on `403` in `send()` and on window `focus`.
- **FIXED:** Docker daemon down / missing `chat-service` certs → Docker stack is up and `infra/certs/chat-service/` is generated; all 17+ Testcontainers tests and `d20-chat-smoke.mjs` ran and passed.

---

## 5. GitHub Issues to File

### Issue 1 — Editing a message while `chatEnabled` is turned off does not refresh rules into Read-Only mode
- **Title:** `[Bug][chat] GroupChatPanel edit() does not call refreshRules() after 403 when admin turns chat off`
- **Labels:** `bug`, `chat`
- **Owner:** `@person-a` (`Vikas-TK`) / `@person-d` (`Tharun Adith`)
- **Reproduction Steps / Failing Command:**
  1. Inspect [GroupChatPanel.tsx](../../frontend/web/src/features/chat/GroupChatPanel.tsx#L1034-L1052) and compare with `send()` at [GroupChatPanel.tsx](../../frontend/web/src/features/chat/GroupChatPanel.tsx#L1070-L1074).
  2. Open a group's `Chat` tab and enter **Edit** mode on one of your messages.
  3. In another tab/browser as admin, set `chatEnabled: false` (`Read only`) for that org/region/global scope.
  4. Submit the edited message without switching window focus.
- **Expected vs. Actual Output:**
  - **Expected:** On `403` from `client.editMessage()`, `GroupChatPanel` calls `await refreshRules()` (matching `send()`) so the chat switches immediately to the `"Read only"` badge and disables editing/sending.
  - **Actual:** `edit()` shows the error alert (`"Chat is turned off"`), but never calls `refreshRules()`, so the composer stays in active edit mode until window refocus, tab switch, or page reload.

### Issue 2 — Running `chat-service` and `group-service` Docker images predate `main` (`aa7b9af`)
- **Title:** `[Bug][chat] Rebuild stale chat-service and group-service Docker containers to match main (aa7b9af)`
- **Labels:** `bug`, `chat`
- **Owner:** `@person-a` (`Vikas-TK`) / Environment
- **Reproduction Steps / Failing Command:**
  ```powershell
  docker ps --format "table {{.Names}}\t{{.CreatedAt}}\t{{.Status}}"
  docker compose exec -T postgres psql -U circleup -d chat_db -tAc "SELECT version, description, success FROM flyway_schema_history ORDER BY installed_rank;"
  # Also observed during live probe without userAccountCreatedAt:
  # POST /api/invites/{token}/accept -> 400 {"message":"userAccountCreatedAt is required"}
  ```
- **Expected vs. Actual Output:**
  - **Expected:** `chat-service` container runs `main` (`aa7b9af`) with Flyway migrations `V1`–`V5` (`polls`, `forward_edit_pin`) and `group-service` container runs `main` (`aa7b9af`, no longer requiring client `userAccountCreatedAt`, exposing `GET /api/groups/contacts`).
  - **Actual:** `circleup-chat-service-1` (`14:51:18`) only has Flyway `V1`–`V3` applied (missing `V4`/`V5` tables/columns), and `circleup-group-service-1` (`16:15:11`) still rejects `POST /api/invites/{token}/accept` with `400 "userAccountCreatedAt is required"` when omitted. Rebuild with `docker compose up -d --build chat-service group-service` and restart dependent services/`apisix` before manual two-browser testing of polls/edit/pin/forward/contacts.
