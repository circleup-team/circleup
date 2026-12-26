# Location Service ? C-10

C-10 owns the initial schema, scoped settings and rules APIs. See the build plan sections 4, 6 and 12. It does not start or stop shares, stream positions, schedule expiry or enforce update throttling.

## Runtime and trust

Use the repository's Java 21 Maven reactor. Run `mvn -B -pl services/location-service -am verify` from the repository root. Docker is required to exercise PostgreSQL and Redis integration. The Docker condition requires execution in CI.

- PostgreSQL defaults to `localhost:5432/location_db` as `location_user`. Supply `LOCATION_DB_PASSWORD` through your local secret store. Override host, port, database or user with `LOCATION_DB_HOST`, `LOCATION_DB_PORT`, `LOCATION_DB_NAME` and `LOCATION_DB_USER`. Boot's `SPRING_DATASOURCE_*` overrides work with the Location Compose fragment.
- Redis uses `REDIS_HOST`, `REDIS_PORT` and optional `REDIS_PASSWORD`. Boot's `SPRING_DATA_REDIS_*` overrides are supported. Set `LOCATION_RULES_CACHE_TTL` to a positive ISO-8601 duration, default `PT15M`.
- HTTPS listens on 8085 and gRPC on 9085. Under `CIRCLEUP_CERTS_DIR` (default `/etc/circleup/certs`) mount `ca/ca.crt`, `location-service/location-service.crt` and `location-service/location-service.key`. Use the project CA and valid service SANs. Local and mock profiles keep TLS and real security checks. They enable SQL formatting only. There is no mock identity provider.
- The shared gateway verifier fails closed. APISIX must strip caller identity headers, verify bearer tokens and supply an identity through a trusted, authenticated gateway path. The platform trust verifier still needs integration. A bearer token sent directly to Location will not establish a principal. Never send identity headers manually.
- APISIX's Location wildcard covers effective GET. Its admin exact and wildcard routes cover GET and PUT, with forward-auth and ADMIN enforcement. The service repeats the ADMIN check. The Compose fragment expects a future Dockerfile and root inclusion. Check the gateway's 9443 listener, assembled routes, service DNS, CA and HTTPS upstream before live tests.

## Storage and consistency

Flyway creates four tables and Hibernate validates them. IDs that refer to other services are UUIDs with no cross-database foreign keys. Instants use PostgreSQL timestamptz and UTC conversion.

1. `location_shares` stores owner, group, LIVE/PIN type, start, expiry, stop and active state. LIVE must expire after start. PIN has no expiry. A stopped session cannot be active or stop before it starts. The partial unique index excludes PIN and historical sessions. Active group, owner and LIVE expiry indexes support later queries. An expired row still marked active occupies its slot until C-11 transitions it.
2. `DELETE /api/v1/location/pins/{pinId}` is for whoever added the pin and for the owner and admins of the group. A live share is only ever stopped by its own user. `pins.id` is both the pin ID and share ID. The composite foreign key with a fixed PIN discriminator excludes LIVE parents. One PIN session owns at most one coordinate pair, optional label and no duplicated identity. C-11 must write both rows atomically. C-13 can identify ownership from the session. Latitude is -90 to 90 and longitude -180 to 180. No live position history is stored here.
3. `rules` has one row per scope and ID. The seed is GLOBAL/GLOBAL with true, 480 minutes and 2 seconds. Scoped rows require at least one value. Missing fields in a replacement PUT inherit, including fields set by an earlier PUT. False is a real override. IDs are case-sensitive ASCII letters or digits followed by letters, digits, dots, underscores or hyphens, at most 128 characters. GLOBAL is reserved. The scope name accepts either case.
4. `audit_log` stores the authenticated actor, LOCATION_RULES_UPDATED, target scope and ID, old/new values as JSON text and the UTC change time. The first insert has a null old value. Each successful PUT and audit row share a transaction.

A-04 supplies RuleContext and RuleScope. RuleResolver and RedisRulesCache use the shared RuleSet, which cannot express these three Location values. LocationRuleValues implements the same field-by-field ORG > REGION > GLOBAL precedence. Missing context skips its lookup. The same type is the PUT body and effective response. Only scoped storage and admin output permit null fields.

Redis stores individual rows under `location:rules:<scope>:<scopeId>`, including an empty value for absent overrides. No effective user results are cached. A cache miss takes a shared lock on the seed row before reading and filling. PUT takes its exclusive lock before lookup and deletes just the changed key after flushing both writes and before commit. This covers newly inserted overrides too. A racing fill either finishes before eviction or waits for the transaction. A rollback can leave a miss but cannot publish a pending rule. Read failures fall back to PostgreSQL and failed cache fills are logged. A Redis eviction exception aborts the write. Calls already in a transaction bypass the cache to avoid publishing uncommitted reads. The trade-off is serialized admin writes and a short database lock on misses. Direct SQL edits bypass invalidation. Use the admin API.

Call `requireEnabled(orgId, region)` before sharing and `validateDuration(orgId, region, minutes)` before starting LIVE. Both use current rules. A disabled feature or duration outside 1..maximum raises a LocationRuleViolation mapped to 422. TC-LOC-01 still needs an end-to-end sharing request in C-11. C-12 should use the resolved minimum interval for Redis throttling. FR-LOC-07 requires later lifecycle integration.

## Postman walkthrough

Use a disposable QA deployment. Trust the project CA in Postman and keep TLS verification on. Set `base` to `https://localhost:9443/api/v1` or your configured HTTPS gateway plus `/api/v1`. Select Bearer Token with a local USER or ADMIN token. Use JSON and `Content-Type: application/json` on PUT. This is a test plan, not a claim of live verification.

1. As ADMIN, GET `{{base}}/admin/location/rules` returns 200. Save the original rows. A fresh database has the following shape. IDs and time are illustrative.

```json
{"items":[{"id":"10000000-0000-4000-8000-000000000001","scope":"GLOBAL","scopeId":"GLOBAL","values":{"locationEnabled":true,"maxLiveShareDurationMinutes":480,"minSecondsBetweenUpdates":2},"updatedBy":null,"updatedAt":"2026-12-22T00:00:00Z"}]}
```

2. As USER, GET `{{base}}/location/rules/effective` returns 200 and the three values directly. Warm the cache before each mutation. Use QA users with no matching overrides, region `south` only and region `south` plus org `team`. These attributes must come from Auth.
3. As ADMIN, PUT each row below. Each 200 response is one row shaped like an item above, with the new values, actor UUID and current timestamp. Replacing a scoped row resets omitted fields to inheritance.

| URL after {{base}} | JSON body | Expected next effective GET |
| --- | --- | --- |
| /admin/location/rules/GLOBAL/GLOBAL | `{"locationEnabled":true,"maxLiveShareDurationMinutes":240,"minSecondsBetweenUpdates":3}` | Unscoped user gets true, 240, 3 |
| /admin/location/rules/REGION/south | `{"maxLiveShareDurationMinutes":60}` | South user gets true, 60, 3 |
| /admin/location/rules/ORG/team | `{"locationEnabled":false}` | Team in south gets false, 60, 3 |
| /admin/location/rules/GLOBAL/GLOBAL | `{"locationEnabled":true,"maxLiveShareDurationMinutes":480,"minSecondsBetweenUpdates":2}` | Team in south immediately gets false, 60, 2 |

Example final effective response (200)

```json
{"locationEnabled":false,"maxLiveShareDurationMinutes":60,"minSecondsBetweenUpdates":2}
```

4. Repeat admin GET and PUT as USER for 403. Without credentials expect 401. As ADMIN send a zero interval, an empty override, incomplete GLOBAL or invalid scope for 400. Location adds a machine-readable `code` (for example `INVALID_REQUEST` or `FEATURE_DISABLED`) and keeps the shared `timestamp`, `status`, `error`, `message`, `path` and optional `fieldErrors`. APISIX can reject a request before the service.
5. Check the corresponding audit rows and TTL on the three specific keys. Restore original rows with PUT. Use disposable data for new overrides since C-10 has no delete API.

For internal RPC verification, import the frozen location.proto in a gRPC client on the internal network. Configure the trusted CA plus an issued client certificate and key. Call `circleup.location.v1.LocationService/GetRules` on `location-service:9085` with `{}`, `{"region":"south"}` and `{"region":"south","orgId":"team"}`. Compare all three fields to REST. Proto JSON may omit default false. An untrusted client must fail TLS. StopUserShares ends the active live shares and pins of one member in a group (`user_id` set, on leave or removal) or of everyone in it (`user_id` absent, on group deletion), and returns how many it ended. Group Service calls it.

The ID of a personal chat works in place of a group ID (`ChatService.GetDirectParticipants`, off with `FEATURE_DIRECT_CARDS` in Chat Service). Its two people can share, see and follow locations only while they may write to each other: after a block, positions are refused and the map and socket are closed to both.
