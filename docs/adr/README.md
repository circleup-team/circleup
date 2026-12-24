# Architecture Decision Records (ADRs)

This directory tracks key architectural decisions for the CircleUp platform.

| ADR | Title | Status | Date | Summary |
|---|---|---|---|---|
| [ADR-001](ADR-001-microservices-architecture.md) | Microservices Architecture with Modular Monorepo & Per-Service Databases | Accepted | 2026-12-23 | Seven domain microservices (`auth`, `call`, `media`, `events`, `location`, `expense`, `group`), PostgreSQL database-per-service isolation, shared `libs/common` & `proto/` |
| [ADR-002](ADR-002-grpc-inter-service-contracts.md) | Proto3 / gRPC Contracts for Inter-Service Communication | Accepted | 2026-12-23 | Synchronous internal communication via `proto/*.proto` (`9081`–`9087`), mTLS channels, `GrpcStatusHttpMapper`, idempotent best-effort cleanup calls |
| [ADR-003](ADR-003-apisix-gateway-and-mtls.md) | Apache APISIX API Gateway, Centralized Auth Verification, and Mutual TLS Trust | Accepted | 2026-12-23 | HTTPS/WSS termination on `9443`, global `X-User-*` stripping, `auth-service` `forward-auth`, fail-closed C-01 mTLS trust via `ApisixGatewayTrustVerifier` |
| [ADR-004](ADR-004-livekit-realtime-calls.md) | LiveKit SFU for Real-Time Group Audio & Video Calls | Accepted | 2026-12-23 | Dedicated LiveKit SFU (`7880`/`7881`/`7882 UDP`), Twirp `RoomService` control, HS256 scoped publish/join tokens signed by `call-service` |
| [ADR-005](ADR-005-redis-caching-and-pubsub.md) | Redis Caching, Scope Invalidation, and Notification Pub/Sub Fan-Out | Accepted | 2026-12-23 | Cache-aside `RuleSet` (`circleup:rules:*`) with `SCAN`/`DEL` invalidation, `GroupMemberCache` Redis Sets, and `/ws/notifications` pub/sub fan-out |
| [ADR-006](ADR-006-money-in-paise.md) | Storing Monetary Amounts in Integer Paise (`BIGINT`) | Accepted | 2026-12-23 | Storing/splitting all INR amounts in exact integer hundredths (`paise`) in PostgreSQL `BIGINT` and gRPC `int64` to prevent IEEE-754 rounding errors |
| [ADR-007](ADR-007-nodejs-media-and-expense-services.md) | Media and Expense Services in Node.js/Express, with Their Own Migration Runner | Accepted | 2026-12-24 | `media-service` and `expense-service` stay on Node.js 22 + Express 5 (the plan said Spring Boot for all 7); `src/migrate.js` replaces Flyway with the same `V<n>__*.sql` and checksum rules |
