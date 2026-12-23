# ADR-001: Microservices Architecture with Modular Monorepo & Per-Service Databases

- **Status:** Accepted
- **Date:** 2026-12-23
- **Deciders:** CircleUp Architecture & Service Owners

## Context

CircleUp combines distinct product capabilities — authentication & identity, group management & moderation, real-time audio/video calling, photo/media albums, scheduled events & reminders, live location sharing, and shared expense splitting — built concurrently by multiple team owners across both Java 21 (Spring Boot) and Node.js runtimes.

We needed an architectural structure that:
1. Prevents cross-team merge conflicts and database coupling while sharing core security, error, rule-resolution, and Protobuf contracts.
2. Allows mixed runtimes (`Java 21 / Spring Boot` + `Node.js`) where each best fits its domain (e.g., S3/MinIO streaming for media, Java/Netty gRPC & LiveKit signaling for backend services).
3. Enables local multi-container bring-up via a single composed Docker stack (`docker-compose.yml` including `infra/compose/*.compose.yml`).

## Decision

Adopt a **domain-oriented microservices architecture housed in a single monorepo**:

1. **Seven Independent Services**:
   - `auth-service` (`8081`/`9081`), `call-service` (`8082`/`9082`), `media-service` (`8083`/`9083`), `events-service` (`8084`/`9084`), `location-service` (`8085`/`9085`), `expense-service` (`8086`/`9086`), and `group-service` (`8087`/`9087`).
   - Services share infrastructure definitions cleanly via modular `infra/compose/<service>.compose.yml` files included from the root `docker-compose.yml`.
2. **Database-per-Service Isolation**:
   - Although hosted on a shared PostgreSQL 16 container in local Docker Compose (`infra/postgres/init.sql`), every service owns a dedicated database and credentials (`auth_db`, `group_db`, `call_db`, `media_db`, `events_db`, `location_db`, `expense_db`) and evolves its own migrations (`Flyway` for Java, `migrations/*.sql` for Node.js).
   - No service reads or joins tables owned by another service; all cross-service queries and lifecycle coordination cross explicit gRPC boundaries.
3. **Selective Shared Libraries in `libs/common` and `proto/`**:
   - Cross-cutting concerns that must behave uniformly across Spring Boot services (`ApiError`, `GlobalExceptionHandler`, `GrpcStatusHttpMapper`, `RuleResolver`, `RedisRulesCache`, `SecurityConfigBase`, `GatewayHeaderFilter`, `ApisixGatewayTrustVerifier`, `MtlsChannelFactory`) live in `libs/common`.
   - Domain logic remains encapsulated inside each service.

## Consequences

### Positive
- Teams iterate independently on schemas, migrations, and runtimes (`pom.xml` reactor modules and Node.js packages) without stepping on other domains.
- Failures in downstream domains (e.g., `media-service` or `location-service` restarts) do not corrupt core identity or group state when paired with best-effort cleanup and cache fallback.
- Database isolation eliminates hidden SQL foreign-key coupling and eases independent scaling or extraction later.

### Negative & Mitigations
- Cross-domain invariants (such as membership verification in calls/events/location or cleanup on group delete) require network calls instead of local SQL joins. Mitigated by Redis Set membership caching (`GroupMemberCache`) and idempotent cleanup RPCs (`StopUserShares`, `DeleteGroupMedia`, `CancelGroupEvents`).
- Local development requires orchestrating multiple containers and migrations. Mitigated by modular `infra/compose/*.compose.yml` includes, automated `init.sql` provisioning, and Mockito / in-process gRPC unit tests runnable without Docker.
