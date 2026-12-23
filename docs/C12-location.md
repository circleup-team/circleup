# C-12 | Live positions and subscriber delivery

FR-LOC-03 and FR-LOC-04 extend the C-11 lifecycle (FR-LOC-06). C-10 resolves each rule from organization, region and then global defaults. A configured false disables Location. The default interval is two seconds.

## Follow one update

1. APISIX verifies the owner's bearer token with Auth. Location accepts identity headers only on HTTPS with the CircleUp CA and the APISIX client certificate. Client authentication is optional at the TLS layer for public health checks. Protected endpoints require a verified identity.
2. Send `PUT /api/v1/location/shares/{shareId}/position` with `{"lat":1.25,"lng":2.5}`. Use a canonical UUID, latitude within +/-85.05112878 and longitude within +/-180. Never send a user ID. The owner and LIVE type are part of the PostgreSQL locking query. The service checks lifecycle, Group membership over mTLS and effective enablement before accessing the allowance.
3. Redis checks the remaining TTL of the C-11 marker `location:share:{shareId}` (absolute share expiry). Within one Lua execution, an existing `location:rate:{userId}` returns HTTP 200 with `{"accepted":false}` and no writes. Otherwise GEOADD uses longitude first and share ID as the member of `location:pos:{groupId}`. A subsequent accepted update overwrites that member. The group key expires at the latest contributing marker deadline. The script sets the rate key for the effective R-LOC-3 seconds and publishes to `location:group:{groupId}`. HTTP 200 with `{"accepted":true}` means Redis accepted the update. It does not acknowledge receipt by a subscriber. The previous interval also applies across groups and rapid share replacements.
4. Each Location instance subscribes to the channel pattern and checks channel against payload. Each group-bound connection has a FIFO queue of up to 512 events and a single writer. Overflow, send failure or a write blocked for over five seconds causes disconnection. The writer drains up to 16 already queued events for a single viewer and group. It checks membership at the start of each batch and rechecks before the next event if five milliseconds have elapsed since the last result. Events arriving after that snapshot require a new membership check. A removal during a batch can therefore race with delivery of already queued frames. Token expiry and the Auth JTI blacklist are checked per frame. A single Redis script checks both the blacklist and the live marker for positions. Missing markers suppress queued positions. Expired sockets are swept every second. Idle revocations take effect on the next delivery attempt. The blacklist check depends on sharing Auth's Redis database. Account status changes that leave membership and the JTI intact require a fresh handshake to be observed.
5. Stop takes the same row lock. The expiry job runs every 30 seconds and skips locked rows until the next pass. After commit, ShareEnded removes the marker and only the ended share's GEO member and publishes SHARE_ENDED. An old event cannot remove a replacement share. The common C-11 event also covers PIN deletion. Consumers should match shareId. C-13 should always filter against active, unexpired PostgreSQL rows.

| HTTP | Meaning |
| --- | --- |
| 400 | Invalid ID or coordinates |
| 401 | Missing or untrusted authentication |
| 403 | No current group membership |
| 404 | Unknown, foreign or PIN share |
| 410 | Stopped or expired LIVE share |
| 422 | Disabled by Location rules |
| 503 | Membership unavailable, Redis unavailable or missing live marker |

Redis Pub/Sub is best effort, at most once with no replay. Reconnect with a valid token and the same group to receive future events. In-flight messages can cross a stop. The update transaction only reads and locks PostgreSQL. Redis and PostgreSQL have no distributed commit. A timeout can leave the client uncertain about acceptance. A failed post-commit cleanup can leave stale GEO members until key expiry and lose the end event. Redis persistence and backup retention require operational review for sensitive coordinates. The application creates no history table. Multi-key scripts assume the team's single Redis instance.

## Gateway and manual test

Use the C-01 CA in the client trust store. Keep certificate verification enabled. See [gateway deployment](../infra/apisix/README.md). PR #120 added the 9443 listener, gateway mounts, Auth and Group. Person A still needs to include infra/compose/location.compose.yml in root Compose. For local verification without changing root Compose, use an additional Compose file in the repository root containing only the include below and pass both files to Docker Compose.

~~~yaml
include:
  - infra/compose/location.compose.yml
~~~

Run `docker compose -f docker-compose.yml -f location.local.yml config --quiet` with local environment variables configured, then use the same file arguments with `up -d --build`. Keep the temporary file out of Git.

 Location expects PostgreSQL on postgres:5432, Redis on redis:6379 and Group on group-service:9087. Internal HTTPS and gRPC ports are 8085 and 9085. Check the HTTPS health probe and Group mTLS before testing.

Import [the collection](C12.postman_collection.json). Use a private local environment with groupId, ownerEmail, ownerPassword, viewerEmail, viewerPassword, outsiderEmail and outsiderPassword. Use synthetic accounts and an existing test group containing only the owner and viewer of these three. The collection defaults to https://localhost:9443. Keep secret variables local and clear tokens after testing.

1. Run each login against `POST /api/v1/auth/login` with `{"email":"{{ownerEmail}}","password":"{{ownerPassword}}"}` and the corresponding viewer and outsider variables. HTTP 200 supplies accessToken. The collection saves ownerToken, viewerToken and outsiderToken.
2. With `Authorization: Bearer {{ownerToken}}`, send `POST /api/v1/groups/{{groupId}}/location/shares` with `{"durationMinutes":15}`. Expect 201. The collection saves id as shareId.
3. Open a separate WebSocket request to `wss://localhost:9443/ws/location?groupId={{groupId}}`. Set Origin to `https://localhost:5173` and Sec-WebSocket-Protocol to `bearer, {{viewerToken}}`. Omit Authorization on this socket. Expect 101 selecting bearer. Browser equivalent from an allowed origin follows. Keep the token in memory.

~~~js
const socket = new WebSocket(
  'wss://localhost:9443/ws/location?groupId=' + groupId, ['bearer', viewerToken]
)
socket.onmessage = event => renderSyntheticEvent(JSON.parse(event.data))
~~~

4. Run First and Immediate in quick succession within R-LOC-3. Expect true and then false. Only the first reaches the viewer. An example frame is `{"type":"POSITION","shareId":"<id>","groupId":"<group>","userId":"<owner>","lat":1.25,"lng":2.5}`. Wait longer than the effective interval and send After interval. Expect true and latitude 1.75. No client frames are needed.
5. Run `DELETE /api/v1/location/shares/{{shareId}}`. Expect 204 and a SHARE_ENDED frame with matching IDs and null coordinates. Repeat the PUT for 410. Repeat with a one-minute LIVE share and wait for expiry plus a scheduler pass.
6. Try outsiderToken on the same group for 403. Missing credentials should fail at APISIX. Removing the viewer must prevent further delivery. A second group's frames must never appear. Reconnect after expiry with a fresh token. Configure additional exact origins through LOCATION_WS_ORIGINS as a comma-separated list.

## TC-LOC-06

Use one isolated synthetic group and one load generator. Prepare 500 distinct owners with active LIVE shares and unused allowances. Set OWNERS_FILE to a private JSON file outside the repo containing 500 objects like `[{"shareId":"<uuid>","token":"<synthetic access token>"}]`. Set GROUP_ID and a distinct member's VIEWER_TOKEN in the process environment. Optional BASE and ORIGIN default to the gateway and viewer origins above. Run `k6 run tests/load/c18-location.js` with a trusted CA. Remove temporary credentials afterward.

The observer connects ten seconds before a burst of 500 PUTs. Synthetic longitude encodes the sender's millisecond timestamp modulo 100 seconds, longer than the measurement window. The receiver records time on frame arrival for each distinct expected share. Require 500 acceptances, 500 deliveries and p95 under 3000 ms. Missing deliveries fail the count even when observed latency looks good. This is a one-viewer burst test. Sustained and many-viewer throughput need separate measurements.

## Viva prompts

Explain why row locks protect lifecycle while Lua serializes per-user updates across instances. Trace the difference between authenticating a token, trusting a gateway certificate and checking membership. Explain why a GEO member is a share ID, how TTL differs from scheduled expiry, why Pub/Sub can miss messages and why HTTP response time cannot demonstrate subscriber p95.
