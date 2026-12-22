# C-13 | Group map and share cleanup

## FR-LOC-05

Send `GET /api/v1/groups/{groupId}/location` to https://localhost:9443 with `Authorization: Bearer {{viewerToken}}`. Use a canonical group UUID. APISIX forward-auth and Location's C-01 certificate checks establish CurrentUser. ADMIN alone grants no access. The response is an uncached array. A successful empty map is HTTP 200 with `[]`.

~~~json
[
  {"shareId":"22222222-2222-4222-8222-222222222222","userId":"11111111-1111-4111-8111-111111111111","name":"Synthetic","type":"LIVE","lat":1.25,"lng":2.5,"label":null,"expiresAt":"2027-01-01T12:15:00Z"},
  {"shareId":"33333333-3333-4333-8333-333333333333","userId":"11111111-1111-4111-8111-111111111111","name":"Synthetic","type":"PIN","lat":3,"lng":4,"label":"Meeting","expiresAt":null}
]
~~~

1. Group IsMember checks the caller. The C-10 rule service resolves ORG, REGION and GLOBAL in that order. A shared lock on the global seed coordinates reads with policy changes.
2. PostgreSQL locks active rows in the group for reading. PIN coordinates come from pins. Only unexpired LIVE share UUIDs are eligible for GEOPOS on `location:pos:{groupId}`. Redis supplies longitude first. Expect GEO quantization. A missing position, including a pending first update, produces no marker. Redis alone cannot establish authorization.
3. Auth GetUsersByIds resolves distinct owners in batches of up to 100 using two-second deadlines and the Location client certificate. The response is joined by ID. Blocked, missing, unnamed or disabled owners are omitted. Only name and UUID leave the service from the profile.
4. Group GetMemberIds checks membership again for viewer and owners. Expiry is checked again before building the response. The result represents a snapshot. A removal committed after the final check can race an in-flight response. Group cache invalidation is required. Refresh this map after reconnecting the C-12 socket because Pub/Sub has no replay.

| HTTP | Behavior |
| --- | --- |
| 400 | Invalid group ID |
| 401 | Authentication rejected |
| 403 | Caller is outside the group |
| 422 | Location disabled for caller |
| 503 | Auth or Group RPC failed, invalid profile response, or required Redis lookup failed. No partial map. |

## FR-LOC-07 and Person A handoff

Group must invoke `circleup.location.v1.LocationService/StopUserShares` after committing membership removal or group deletion and invalidating membership cache. Use the generated stub over mandatory mTLS to location-service:9085 with the Group client identity. Only the Group leaf with CN and DNS SAN group-service may perform cleanup. GetRules retains existing mTLS access. Requests have one of these forms using real synthetic fixture UUIDs.

~~~json
{"groupId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","userId":"11111111-1111-4111-8111-111111111111"}
~~~

Use both fields on removal and leave. On group deletion omit userId entirely.

~~~json
{"groupId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}
~~~

An empty userId is INVALID_ARGUMENT. A different trusted service receives PERMISSION_DENIED. An absent or untrusted client certificate fails TLS. The response contains stoppedCount and stoppedAt as a UTC protobuf timestamp. Repeating a completed cleanup returns zero. Never replay an old removal across a later rejoin. Coordinate callback ordering and durable delivery with Person A. The Group callbacks are absent in the reviewed base.

From the isolated internal test network with authorized Group credentials mounted, set CERTS to the C-01 mount root and REQUEST to the appropriate synthetic JSON above. Run from the repository root with grpcurl and the standard protobuf imports available.

~~~sh
grpcurl -cacert "$CERTS/ca/ca.crt" -cert "$CERTS/group-service/group-service.crt" -key "$CERTS/group-service/group-service.key" -import-path proto/src/main/proto -proto location.proto -d "$REQUEST" location-service:9085 circleup.location.v1.LocationService/StopUserShares
~~~

Check that only the requested group and owner were affected, repeat for zero, then try the deletion variant on a disposable group. Verify SHARE_ENDED frames for remaining members, missing session keys and GEO members, and removed PIN records. A failed post-commit Redis cleanup can leave a stale member. The map ignores it.

Manual stop, expiry, cleanup and rule changes share the C-11 end path. Starts and uploads take the policy read lock before share locks. Cleanup holds the policy write lock and locks active group rows in ID order. This deliberately serializes cleanup with starts across groups. Rule edits that could disable sharing run synchronous cleanup inside the edit transaction. Auth supplies current organization and region. The changed scope and final effective policy must both match before termination. Missing context or an Auth outage aborts the edit. Re-enabling does not revive shares. The global scan and remote calls while holding locks may delay traffic in large deployments. No schema changes or new location history are required.

## Manual acceptance

Import [the Postman collection](C13.postman_collection.json) and use the [C-12 deployment guide](C12-location.md). Trust the development CA. Configure base, groupId, ownerName and the Email and Password variables for owner, viewer and outsider, for example ownerEmail and ownerPassword. Keep credentials and tokens private and local. Select an isolated group where viewer can remove the sharing user named owner. The outsider must be a nonmember.

1. Run the three logins. Start sharing for 15 minutes, send the synthetic position and create the Meeting PIN. The collection captures shareId and pinId. Verify both names and the approximate LIVE coordinates on the viewer map. Verify outsider and anonymous denial.
2. Stop LIVE. Confirm the PIN remains, then remove it. Wait past the effective throttle interval. Start the one-minute example and send its position. Confirm visibility immediately and absence at one minute, even before the expiry job runs.
3. For the final request, create another active share. In the disposable group, remove the sharer as a permitted manager via `DELETE /api/groups/{groupId}/members/{userId}`. The former member should receive 403 and the viewer should see no marker. Confirm actual termination independently through the callback procedure. Repeat with `POST /api/groups/{groupId}/leave` and `DELETE /api/groups/{groupId}` using separate fixtures. These operations change membership or delete the group, so they are intentionally outside the collection.
4. Exercise scoped disablement using the C-10 admin APIs. Verify an explicit enabled organization survives a regional disable, and disabling that organization ends its remaining shares. Check that unrelated groups and scopes retain eligible markers. Clear test credentials.

## File guide and viva

- LocationMapController and LocationMapService implement HTTP binding, map assembly and scoped cleanup. GroupClient adds the roster call. AuthClient batches profiles.
- LocationGrpcServer attaches GroupCleanupGuard. LocationGrpcService validates presence and UUIDs and converts results to protobuf.
- LocationShareRepository defines row locks. LocationRuleService publishes effective policy change events. ShareService centralizes termination. PositionService coordinates uploads with policy writers.
- ShareApiTest, LocationMapServiceTest and ShareServiceTest cover HTTP, map filtering and lifecycle. LocationRuleServiceTest supplies the event publisher. LocationGrpcServerTest and TestMtlsCertSupport cover peer identities and a synthetic Auth RPC. LocationIntegrationTest exercises PostgreSQL, Redis, races and scope handling with Docker.
- This guide and C13.postman_collection.json describe acceptance and the Group handoff.

For viva, explain why mTLS identity and method authorization are separate, how proto optional presence differs from an empty string, why a map needs PostgreSQL even with GEO, how locking prevents resurrection, and why a hidden marker alone cannot prove that Group sent cleanup.
