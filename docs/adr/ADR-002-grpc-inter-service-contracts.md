# ADR-002: Proto3 / gRPC Contracts for Inter-Service Communication

- **Status:** Accepted
- **Date:** 2026-12-23
- **Deciders:** CircleUp Backend Owners

## Context

Microservices in CircleUp frequently need synchronous, strongly typed answers from peer services:
- `call-service`, `events-service`, `location-service`, `media-service`, and `expense-service` must verify group membership (`IsMember`), resolve member lists (`GetMemberIds`), fetch group summaries (`GetGroup`), or push user/group notifications (`NotifyUsers`, `NotifyGroup`).
- `group-service` must resolve user profiles (`AuthService.GetUsersByIds`) and trigger downstream cleanup (`LocationService.StopUserShares`, `MediaService.DeleteGroupMedia`, `EventsService.CancelGroupEvents`) on member departure or group deletion.
- Both Java 21 (Spring Boot) and Node.js (`media-service`, `expense-service`) services participate in internal RPCs.

## Decision

Standardize all synchronous service-to-service communication on **Proto3 contracts + gRPC** stored centrally under [`proto/src/main/proto/`](../../proto/src/main/proto):

1. **Frozen Contract Registry (`proto/`)**:
   - Seven versioned `.proto` contracts: `auth.proto` (`9081`), `call.proto` (`9082`), `media.proto` (`9083`), `events.proto` (`9084`), `location.proto` (`9085`), `expense.proto` (`9086`), and `group.proto` (`9087`).
   - UUIDs are modeled uniformly as `string`, and timestamps use `google.protobuf.Timestamp`.
   - Java stubs generate via `protobuf-maven-plugin` / gRPC Java into `com.circleup:proto`; Node.js services load the same `.proto` sources directly.
2. **Isolated gRPC Listeners with mTLS**:
   - Java gRPC servers bind dedicated internal ports (`9081`–`9087`) via `MtlsChannelFactory` / Netty TLS reading runtime cert/key/CA paths from env vars (`CIRCLEUP_CERTS_DIR`, `GRPC_TLS_CERT_PATH`, `GRPC_TLS_KEY_PATH`, `GRPC_TLS_CA_PATH`), never exposed outside `circleup-net`.
3. **Uniform Status Mapping & Idempotent Cleanup**:
   - Downstream gRPC `Status.Code` errors map consistently to HTTP `ApiError` responses via `GrpcStatusHttpMapper` in `libs/common` (e.g., `INVALID_ARGUMENT`/`FAILED_PRECONDITION` -> `400`, `PERMISSION_DENIED` -> `403`, `NOT_FOUND` -> `404`, `ALREADY_EXISTS`/`ABORTED` -> `409`).
   - Lifecycle cleanup RPCs (`StopUserShares`, `DeleteGroupMedia`, `CancelGroupEvents`, `CancelGroupExpenses`) are designed to be idempotent and invoked best-effort by `GrpcGroupCleanupClient` so temporary downstream downtime logs a warning without failing primary group mutations.

## Consequences

### Positive
- Single source of truth prevents field/enum drift across Java and Node.js teams (`CODEOWNERS` and CI protobuf compilation enforce compatibility on every PR).
- Strong compile-time contracts + `InProcessServerBuilder` enable fast, deterministic cross-service integration tests with zero network or Docker dependencies.
- Decouples external REST/WebSocket gateway APIs (`/api/v1/...`, `/ws/...`) from internal RPC contracts.

### Negative & Mitigations
- Adding or altering an RPC requires coordinating `.proto` updates before dependent services consume it. Mitigated by frozen contract milestones (e.g., D-02 `group.proto`) and backward-compatible proto3 field numbering.
- Synchronous gRPC chains can propagate latency or unavailability. Mitigated by Redis Set membership caching (`GroupMemberCache`), bounded RPC deadlines (`SHUTDOWN_TIMEOUT`, `CALL_GRPC_DEADLINE`), and best-effort cleanup calls.
