# ADR-005: Redis Caching, Scope Invalidation, and Notification Pub/Sub Fan-Out

- **Status:** Accepted
- **Date:** 2026-12-23
- **Deciders:** Group Service & Platform Owners (Tasks A-04, A-08, A-13, A-14)

## Context

`group-service` sits on the hot path for almost every peer microservice and real-time notification flow:
- `IsMember` / `GetMemberIds` are queried repeatedly before location shares, call starts, event RSVPs, media uploads, and expense splits.
- Effective rules (`ORG > REGION > GLOBAL`) are evaluated on group invite acceptance and exposed across `/api/rules/effective` (and replicated across sibling services).
- Notifications triggered via gRPC (`NotifyUsers` / `NotifyGroup`) must persist durably in PostgreSQL while also pushing immediately to any active `/ws/notifications` WebSocket session regardless of which `group-service` replica holds the socket.

## Decision

Standardize on **Redis 7 (`redis:7-alpine`)** on `circleup-net:6379` for three coordinated patterns:

1. **Scoped Rules Cache-Aside & Pattern Invalidation (`circleup:rules:*`)**:
   - `RedisRulesCache` (`libs/common`) caches resolved `RuleSet` JSON snapshots keyed by `(orgId, regionCode)` with configurable TTL (`GROUP_RULES_CACHE_TTL`, default `PT15M`).
   - Corrupt JSON or missing cache values degrade transparently to a DB lookup via `RuleResolver` (`ORG > REGION > GLOBAL > RuleSet.DEFAULT`).
   - When an admin updates rules (`PUT /api/admin/rules`), `RulesService` writes PostgreSQL (`rules` + `audit_log` with `before_state`/`after_state`) and delegates to `RedisRulesCacheInvalidator`, which evicts direct keys and uses non-blocking `SCAN` + `DEL` on impacted composite keys (`:org:*`, `:region:*`).
2. **Group Membership Redis Set Cache (`circleup:group:<groupId>:members`)**:
   - `GroupMemberCache` stores group member UUIDs in Redis Sets with TTL (`GROUP_MEMBER_CACHE_TTL`, default `PT15M`):
     - `isMember` uses `SISMEMBER` (checking `hasKey` to avoid hitting PostgreSQL for cached non-members) and warms via `SADD` on miss when DB rows exist.
     - `getMemberIds` uses `SMEMBERS`, warming from DB on miss and skipping `SADD` on empty groups.
     - Membership mutations maintain coherence: invite accept invokes `addMember` (`SADD` only if key is warm), member remove/leave invokes `removeMember` (`SREM` or `DEL` fallback on Redis error), and group delete calls `invalidate` (`DEL`).
     - Any Redis `DataAccessException` logs a warning and falls back directly to PostgreSQL without failing requests.
3. **Notification Fan-Out via Redis Pub/Sub (`circleup:notifications`)**:
   - `NotificationService` persists rows in PostgreSQL (`notifications`), then publishes `NotificationResponse` JSON payloads to `RedisNotificationPublisher` (`GROUP_NOTIFICATIONS_CHANNEL`, default `circleup:notifications`).
   - Every `group-service` instance subscribes via `NotificationMessagingConfig` (`RedisMessageListenerContainer`) -> `RedisNotificationSubscriber` -> `NotificationWebSocketSessionRegistry.sendToUser(userId, payload)`, pushing real-time JSON frames over authenticated `/ws/notifications` sessions while pruning closed or broken sockets.
   - Pub/Sub publish failures degrade gracefully without losing persisted DB notifications (retrievable via `GET /api/v1/notifications`).

## Consequences

### Positive
- Sub-millisecond authorization checks (`SISMEMBER`) and rule lookups under read-heavy peer gRPC load.
- Horizontal scale-out ready for WebSocket notification delivery without sticky sessions at APISIX.
- Resilient fail-open-to-DB behavior keeps group operations available even if Redis experiences transient timeouts.

### Negative & Mitigations
- Potential brief staleness if DB were modified out-of-band without invalidation. Mitigated by bounded `PT15M` TTLs and keeping all mutations routed through service methods that update/evict the cache.
- Pub/Sub delivery is at-most-once if a user's browser socket is temporarily disconnected. Mitigated by always persisting notifications to PostgreSQL first (`is_read = FALSE`) so `frontend/web` fetches missed items via REST on reconnect and deduplicates incoming WebSocket events.
