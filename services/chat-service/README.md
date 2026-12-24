# Chat Service

Group chat for CircleUp (D-18). Java 21, Spring Boot, database `chat_db`.
HTTPS 8088 and mTLS gRPC 9088 (`proto/src/main/proto/chat.proto`) are internal
to circleup-net. Apps reach it through APISIX (`infra/apisix/routes/chat.yaml`).
The internal health endpoint is `GET /actuator/health`.

## Endpoints

All need a bearer token. Only members of the group can send or read; Chat
Service asks Group Service (`IsMember`, gRPC 9087) on every request.

| Method and path | What it does |
| --- | --- |
| `POST /api/v1/groups/{groupId}/messages` | Sends `{"body":"...","clientMessageId":"<uuid, optional>"}`. 201 with the message. Resending with the same `clientMessageId` returns the stored message with 200, so a retry after a timeout never posts twice. |
| `GET /api/v1/groups/{groupId}/messages?before=&limit=` | History, oldest first. `limit` 1 to 100 (default 50). Pass the `nextBefore` of a page as `before` to get older messages; `hasMore` says whether there are any. |
| `GET /api/v1/chat/rules/effective` | The chat rules that apply to the caller. |
| `GET /api/v1/admin/chat/rules` | Admins: every rule row. |
| `PUT /api/v1/admin/chat/rules/{scope}/{scopeId}` | Admins: replace the rules of `GLOBAL/GLOBAL`, `REGION/{region}` or `ORG/{orgId}`. Each change is written to `audit_log`. |

Errors use the shared `ApiError` body: 400 empty or too long message, bad
`limit` or `before`; 401 no token; 403 not a member, or chat is off; 429 past
the per-minute limit; 503 Group Service not reachable.

A message is a JSON object with `messageId`, `groupId`, `senderId`, `type`
(`TEXT`, or `SYSTEM` from D-20 on), `body`, `createdAt` and `deleted`.

## Rules

Each rule comes from the user's ORG if set there, else their REGION, else GLOBAL.

| Rule | Column | GLOBAL default |
| --- | --- | --- |
| R-CHAT-1 members can send messages (reading stays allowed) | `chat_enabled` | true |
| R-CHAT-2 longest message, in characters | `max_message_length` (1 to 4000) | 2000 |
| R-CHAT-3 messages per member, group and minute | `max_messages_per_minute` (1 to 600) | 30 |

Rules are cached in Redis under `chat:rules:<scope>:<scopeId>` and the minute
counters live under `chat:rate:<groupId>:<userId>:<minute>`. If Redis cannot
count, messages are allowed rather than blocked.

## Tables (Flyway `V1__init.sql`)

`messages`, `chat_reads` (read position per member and group, used from D-20
for unread counts), `rules` and `audit_log`.

## Local setup

1. From the repository root run `bash infra/certs/generate-certs.sh`. It adds
   the chat-service certificate and keeps the existing CA and certificates.
2. A fresh PostgreSQL volume runs `infra/postgres/init.sql`. On an existing
   volume run only its chat-service block once as the database administrator.
3. Run `docker compose up -d --build chat-service`, then
   `docker compose up -d --force-recreate apisix` so APISIX loads the chat routes.
4. `docker compose ps chat-service` should show it healthy.

Tests: `mvn -pl services/chat-service -am test` (the integration tests need Docker).
