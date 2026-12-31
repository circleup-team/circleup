# CircleUp Architecture

CircleUp is a modular, container-first social groups platform structured as a polyglot monorepo built around Apache APISIX, Java 21 / Spring Boot microservices, Node.js microservices, shared Protobuf/gRPC internal contracts, and a React + TypeScript web client (`frontend/web`).

---

## 1. System Overview & Service Boundaries

All seven backend services and supporting infrastructure containers run on an isolated Docker bridge network (`circleup-net`). Only the API gateway (`apisix`) and LiveKit WebRTC/signaling ports are exposed externally; backend HTTP and gRPC ports remain internal to `circleup-net`.

```mermaid
flowchart LR
    Browser["frontend/web\n(React 19 + Vite)"] -->|"HTTPS :9443\nWSS /ws/*"| APISIX["Apache APISIX\n(:9443 TLS / :9080 -> 301)"]
    Browser -->|"WebRTC / WS\n:7880 / :7881 / :7882 UDP"| LiveKit["LiveKit Server"]

    APISIX -->|"forward-auth\n:8081/api/v1/auth/verify"| Auth["auth-service\nHTTPS :8081 | gRPC :9081"]
    APISIX -->|"HTTPS + APISIX Client Cert\n+ X-User-* headers"| Group["group-service\nHTTPS :8087 | gRPC :9087"]
    APISIX -->|"HTTPS"| Call["call-service\nHTTPS :8082 | gRPC :9082"]
    APISIX -->|"HTTPS"| Media["media-service\nHTTPS :8083 | gRPC :9083"]
    APISIX -->|"HTTPS"| Events["events-service\nHTTPS :8084 | gRPC :9084"]
    APISIX -->|"HTTPS"| Location["location-service\nHTTPS :8085 | gRPC :9085"]
    APISIX -->|"HTTPS"| Expense["expense-service\nHTTPS :8086 | gRPC :9086"]

    Auth --> PG[("PostgreSQL 16\nPer-Service DBs")]
    Group --> PG
    Call --> PG
    Media --> PG
    Events --> PG
    Location --> PG
    Expense --> PG

    Group --> Redis[("Redis 7\nCache & Pub/Sub")]
    Auth --> Redis
    Call --> Redis
    Events --> Redis
    Location --> Redis
    Media --> Redis
    Expense --> Redis

    Media --> MinIO[("MinIO S3\n:9000 / :9001")]
    Call -->|"http://livekit:7880"| LiveKit
```

### Service Inventory

| Component | Stack | Internal REST / WS Port | Internal gRPC Port | Database (`postgres`) | Primary Responsibility |
|---|---|---|---|---|---|
| `frontend/web` | React 19, TypeScript, Vite 8, LiveKit Client, Leaflet | Vite dev / static bundle | — | — | Unified SPA for Auth, Groups, Invites, Notifications, Location Map, Calls, Events, Admin Console |
| `auth-service` | Java 21, Spring Boot | `8081` (HTTPS) | `9081` (mTLS) | `auth_db` (`V1`–`V2`) | Registration, login, JWT/refresh token rotation & revocation, forward-auth verification, user lookups, auth rules |
| `call-service` | Java 21, Spring Boot | `8082` (HTTPS) | `9082` (mTLS) | `call_db` (`V1`–`V3`) | 1:1 & group audio/video call state, LiveKit token issuance, ring/auto-end lifecycle, call rules |
| `media-service` | Node.js 22, Express 5 ([ADR-007](adr/ADR-007-nodejs-media-and-expense-services.md)) | `8083` (HTTPS) | `9083` (mTLS) | `media_db` (`V1`–`V2`) | Group/event photo albums, media uploads & thumbnails via MinIO (`circleup-media`), storage quotas & media rules |
| `events-service` | Java 21, Spring Boot | `8084` (HTTPS) | `9084` (mTLS) | `events_db` (`V1`) | Group events, RSVPs, Redis-scheduled due reminders, starting event calls, event rules |
| `location-service` | Java 21, Spring Boot | `8085` (HTTPS + `/ws/location*`) | `9085` (mTLS) | `location_db` (`V1`) | Live group location sharing, fixed pins, WebSocket broadcast updates, location rules |
| `expense-service` | Node.js 22, Express 5 ([ADR-007](adr/ADR-007-nodejs-media-and-expense-services.md)) | `8086` (HTTPS) | `9086` (mTLS) | `expense_db` (`V1`–`V2`) | Group expenses, split calculation, debt simplification, balance settlements, expense rules |
| `group-service` | Java 21, Spring Boot | `8087` (HTTPS + `/ws/notifications*`) | `9087` (mTLS) | `group_db` (`V1`–`V2`) | Groups, membership & roles, invites, notification persistence & WS fan-out, moderation reports, scoped rule engine |

Shared Java platform libraries live in [`libs/common`](../libs/common) (`ApiError`, `GlobalExceptionHandler`, `GrpcStatusHttpMapper`, `RuleResolver`, `RedisRulesCache`, `SecurityConfigBase`, `GatewayHeaderFilter`, `ApisixGatewayTrustVerifier`, `MtlsChannelFactory`), and shared gRPC contracts live in [`proto`](../proto).

---

## 2. Network & Gateway Architecture

All external traffic enters `circleup-net` through **Apache APISIX (`3.9.1-debian`)** configured in [`infra/apisix/`](../infra/apisix/README.md) (`config.yaml` and generated standalone `apisix.yaml` managed by `build-apisix-yaml.py`):

1. **TLS Termination & HTTP Redirect**:
   - External clients connect over HTTPS to **port `9443`** (`TLSv1.2` / `TLSv1.3`, HTTP/2).
   - Port **`9080`** redirects plain HTTP requests with `301` to `https://$host:9443`.
2. **Global Header Stripping & CORS**:
   - A `serverless-pre-function` global rule (priority `10000`) strips every inbound `X-User-*` header before routing so clients cannot spoof gateway-injected identity headers.
   - A `cors` global rule (priority `4000`) permits local/LAN frontend dev origins with `Authorization`, `Content-Type`, `Idempotency-Key`, and `Sec-WebSocket-Protocol`.
3. **Authentication & `forward-auth`**:
   - External calls to `/api/v1/auth/verify` are blocked at priority `200` (`403`).
   - Public auth endpoints (`/api/v1/auth/register`, `/login`, `/refresh`, `/public-key`, `/password/forgot`, `/password/reset`) bypass `forward-auth`.
   - All protected REST routes (`/api/v1/...`, `/api/...`) and WebSocket routes (`/ws/location*`, `/ws/notifications*` with `enable_websocket: true`) invoke APISIX `forward-auth` against `https://auth-service:8081/api/v1/auth/verify` (`ssl_verify: true` against `/etc/circleup/certs/ca/ca.crt`).
   - On `200 OK`, APISIX injects verified `X-User-Id`, `X-User-Role`, `X-User-Region`, and `X-User-Org` headers upstream.
   - Admin routes additionally enforce `X-User-Role == ADMIN` in a gateway `serverless-post-function` (priority `-2000`) alongside Spring Security `@EnableWebSecurity` rules.
4. **APISIX-to-Service Mutual TLS (`ApisixGatewayTrustVerifier`)**:
   - Root Certificate Authority and service leaf certificates live under `/etc/circleup/certs/` inside containers (generated locally by `infra/certs/generate-certs.sh`, never committed).
   - Spring Boot services (`auth-service`, `group-service`, `call-service`, `events-service`, `location-service`) enable HTTPS (`client-auth: want`) and configure `GatewayHeaderFilter` with `ApisixGatewayTrustVerifier.fromDirectory(certsDir)`.
   - `ApisixGatewayTrustVerifier` fails closed unless the servlet TLS connector supplies an X.509 client chain whose leaf certificate is directly signed by the configured CircleUp CA, carries clientAuth EKU (`1.3.6.1.5.5.7.3.2`), and contains DNS SAN `apisix`.

---

## 3. Data Stores & Persistence

Each stateful backend component maintains strict ownership of its own schema:

- **PostgreSQL 16 (`postgres:16-alpine`)**:
  - Provisioned cleanly on boot by [`infra/postgres/init.sql`](../infra/postgres/init.sql) with one database and role per microservice (`auth_db`, `location_db`, `group_db`, `media_db`, `expense_db`, `call_db`, `events_db`).
  - Java services manage schema evolution through **Flyway** (`classpath:db/migration/V*.sql`); Node.js services (`media-service`, `expense-service`) run SQL migrations in `migrations/` via `migrate.js`, a small runner that keeps Flyway's `V<n>__*.sql` naming, per-file transactions and checksum checks ([ADR-007](adr/ADR-007-nodejs-media-and-expense-services.md)).
  - All primary/foreign keys are `UUID`, all timestamps are UTC `TIMESTAMPTZ`, and rich payloads (such as group metadata, rules, notification data, and `audit_log` `before_state`/`after_state`) use `JSONB`.
- **Redis 7 (`redis:7-alpine`)**:
  - Shared cache and coordination layer on `circleup-net:6379`:
    - **Effective Rules Cache-Aside** (`circleup:rules:*` via `RedisRulesCache` in `libs/common`, default TTL `PT15M`, scanned/evicted by `RedisRulesCacheInvalidator` on rule updates).
    - **Group Membership Set Cache** (`circleup:group:<groupId>:members` via `GroupMemberCache` using `SADD`, `SISMEMBER`, `SMEMBERS`, `SREM`, `DEL`, default TTL `PT15M`, DB fallback on miss/error).
    - **Real-Time Notifications Pub/Sub** (`circleup:notifications` channel published by `NotificationService` -> `RedisNotificationPublisher` and fanned out across WebSocket instances by `RedisNotificationSubscriber`).
    - **Events Reminder Queue** (sorted set `circleup:events:reminders:due` in `events-service`).
- **MinIO (`cgr.dev/chainguard/minio`)**:
  - S3-compatible object storage (`:9000` API / `:9001` console) used by `media-service` (`circleup-media` bucket) for original media uploads and generated thumbnails.
- **etcd (`quay.io/coreos/etcd:v3.5.17`)**:
  - Backing coordination store (`:2379`) paired with APISIX in [`docker-compose.yml`](../docker-compose.yml).

---

## 4. Inter-Service Communication (Proto3 / gRPC)

Synchronous service-to-service queries and lifecycle side-effects use **Proto3 gRPC contracts** compiled from [`proto/src/main/proto/`](../proto/src/main/proto):

| Proto Contract | Provider Service | Port | Key RPCs | Primary Consumers |
|---|---|---|---|---|
| `auth.proto` (`circleup.auth.v1.AuthService`) | `auth-service` | `9081` | `GetUser`, `GetUsersByIds`, `GetUserAge`, `FindByEmailOrPhone`, `GetRules` | `group-service`, `expense-service`, `events-service`, `location-service` |
| `call.proto` (`circleup.call.v1.CallService`) | `call-service` | `9082` | `StartCall`, `GetActiveCall`, `GetRules` | `events-service` |
| `media.proto` (`circleup.media.v1.MediaService`) | `media-service` | `9083` | `GetRules`, `GetAlbum`, `ListGroupAlbums`, `GetGroupStorageUsage`, `DeleteGroupMedia` | `group-service` (cleanup on group delete) |
| `events.proto` (`circleup.events.v1.EventsService`) | `events-service` | `9084` | `GetRules`, `CancelGroupEvents` | `group-service` (cleanup on group delete) |
| `location.proto` (`circleup.location.v1.LocationService`) | `location-service` | `9085` | `GetRules`, `StopUserShares` | `group-service` (cleanup on member remove/leave & group delete) |
| `expense.proto` (`circleup.expense.v1.ExpenseService`) | `expense-service` | `9086` | `GetRules`, `HasUnsettledBalances`, `GetGroupBalanceSummary`, `CancelGroupExpenses` | `group-service` |
| `group.proto` (`circleup.group.GroupService`) | `group-service` | `9087` | `IsMember`, `GetMemberIds`, `GetGroup`, `AreFriends`, `CanDirectMessage`, `CanDirectCall`, `NotifyUsers`, `NotifyGroup`, `GetRules` | `call-service`, `events-service`, `location-service`, `media-service`, `expense-service` |
| `chat.proto` (`circleup.chat.v1.ChatService`) | `chat-service` | `9088` | `GetRules`, `PostSystemMessage`, `PostDirectCallSystemMessage`, `PostCardMessage`, `CardsChanged`, `IsDirectParticipant` | `call-service`, `expense-service`, `media-service` |

### Key Cross-Service Flows

1. **Scoped Rule Resolution (`ORG > REGION > GLOBAL`)**:
   - `RuleResolver` + `RedisRulesCache` in `libs/common` resolve effective configuration limits for a user/group context (`orgId`, `region`), falling back cleanly to DB and in-memory defaults.
2. **Notifications Fan-Out**:
   - Peer services call `GroupService.NotifyUsers` or `GroupService.NotifyGroup` (`group-service:9087`) over mTLS gRPC -> `group-service` persists rows into `notifications`, publishes JSON events to Redis Pub/Sub (`circleup:notifications`), and delivers live WebSocket messages over `/ws/notifications` while keeping REST polling (`/api/v1/notifications`) consistent.
3. **Downstream Cleanup on Member Departure / Group Deletion**:
   - `GrpcGroupCleanupClient` in `group-service` performs best-effort mTLS gRPC cleanup calls (`StopUserShares` with `userId` on member remove/leave; `StopUserShares` without `userId`, `MediaService.DeleteGroupMedia`, and `EventsService.CancelGroupEvents` on group delete) without rolling back local PostgreSQL transactions if a downstream peer is temporarily unreachable.
4. **Shared Error Semantics**:
   - `GrpcStatusHttpMapper` and `GlobalExceptionHandler` in `libs/common` translate gRPC `Status.Code` values (`INVALID_ARGUMENT`/`FAILED_PRECONDITION` -> `400`, `UNAUTHENTICATED` -> `401`, `PERMISSION_DENIED` -> `403`, `NOT_FOUND` -> `404`, `ALREADY_EXISTS`/`ABORTED` -> `409`, `DEADLINE_EXCEEDED` -> `504`, `UNAVAILABLE` -> `503`) into uniform `ApiError` JSON payloads without leaking stack traces.
   - Where a client has to tell cases of one status apart, `ApiError.error` carries a code instead of the reason phrase. The shared ones are in `ErrorCodes` (`libs/common`):

     | Status | Code | Sent by | Meaning |
     |---|---|---|---|
     | 403 | `DM_NOT_ALLOWED` | Chat | The other person does not accept direct messages from the caller |
     | 403 | `CALL_NOT_ALLOWED` | Call | The other person does not accept direct calls from the caller |
     | 403 | `USER_BLOCKED` | Group, Chat, Call | One of the two blocked the other |
     | 409 | `REQUEST_ALREADY_PENDING` | Group | The caller already has an open friend request there |
     | 409 | `ALREADY_FRIENDS` | Group | The two are friends already |
     | 422 | `CANNOT_ADD_SELF` | Group | A friend request to oneself |
     | 429 | `TOO_MANY_REQUESTS` | Auth, Group | Over the hourly limit |
5. **Friends and Direct Contact**:
   - Group Service owns friends, friend requests, blocks and the "who can message / call me" settings. `chat-service` asks `CanDirectMessage` before it creates a direct conversation and before every direct message; `call-service` asks `CanDirectCall` before it starts a direct call. A block of either side always refuses. Group chats and group calls never ask.
   - The answer comes from two short-lived Redis keys (30 s): `circleup:contact:privacy:<user>` and `circleup:contact:pair:<low>:<high>`. A change of a friendship, block or setting clears its key after the commit. People with nothing in common are not cached.
   - `GET /contacts` also lists friends who share no group with the caller (shared group count 0). `GET /friends/access` returns the display name and picture with each answer, so an old direct chat keeps its name after a friendship ends.
   - A friend request to an email address or phone number gets the same answer, and the same row under Outgoing, whether or not somebody uses it.
