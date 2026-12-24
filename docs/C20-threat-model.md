# C-20 • CircleUp threat model

Person C • Architecture baseline `0c9b032` • Companion [C-19 report](https://github.com/circleup-team/circleup/blob/be64ff6830b3732f673931f93c8857188d0e07c2/docs/C19-security-report.md)

## Scope and trust boundaries

The [architecture](architecture.md) identifies seven application services. This review covers their data flows and shared dependencies. The tables are design risks and acceptance tests. They do not claim each safeguard has shipped. Check the linked code and rerun the checks on the release candidate. The [C-19 evidence](https://github.com/circleup-team/circleup/blob/be64ff6830b3732f673931f93c8857188d0e07c2/docs/C19-security-report.md) covers two packaged services and seven anonymous gateway requests only.

| Boundary | Data crossing it | Required trust decision |
| --- | --- | --- |
| Browser or mobile client → APISIX | Credentials, bearer tokens, file bodies, coordinates, WSS upgrades | Require TLS, strip client identity headers, bound request size and rate, verify identity for protected requests. |
| APISIX → application | Verified user, role, region, organization | Accept identity only from the authenticated gateway. Prevent public access to application and management ports. |
| Service → service | Membership, profiles, rule decisions, cleanup via gRPC | Authenticate the calling workload, authorize each operation and enforce deadlines. An authenticated service is not automatically an administrator. |
| Services → PostgreSQL, Redis and MinIO | Records, cache entries, revocation state, event streams, objects | Isolate credentials and keys, restrict read/write roles, encrypt sensitive traffic and apply retention to backups too. |
| Client ↔ LiveKit | Room grants, signaling and real-time media | Bind short-lived grants to a user and room. Revoke participation on group removal. |
| Operators and CI → runtime | Images, certificates, configuration and logs | Review dependency changes, scope deploy rights, rotate secrets and keep request bodies and tokens out of diagnostics. |

Assume an anonymous client, a signed-in member, a former member, a malicious tenant administrator or a compromised workload. Treat client IDs and cache values as untrusted. A membership or policy dependency outage must deny the protected action without exposing other users' data.

**Reading the tables.** High means cross-user disclosure, identity or financial compromise, or loss of a critical service. Medium means limited disruption or an accountability gap. Priority reflects impact and exposure before mitigation. Each row pairs a safeguard with a check to run on synthetic data in an isolated environment.

## [Auth](../services/auth-service) • sessions, accounts and policy

Review AuthService, TokenService, UserService and AuthRuleService.

| STRIDE | Priority and risk | Required control and verification |
| --- | --- | --- |
| Spoofing | High • A logged-out session still identifies a user | Enforce expiry and revocation at HTTP and socket entry points. After logout the same token must fail on both. |
| Tampering | High • Untrusted profile input changes role or organization | Allowlist mutable fields. Confirm a profile edit leaves privileged attributes unchanged. |
| Repudiation | Medium • An operator denies changing an account rule | Record actor, rule, before/after values and request ID. Correlate a test change without storing credentials. |
| Information disclosure | High • Token or profile fields escape through responses or logs | Minimize DTOs and redact secrets. Inspect synthetic login errors and account search results for excess fields. |
| Denial of service | High • Sign-in bursts exhaust password hashing capacity | Bound concurrent work and apply fair limits. Verify a throttled account cannot block unrelated sign-ins. |
| Elevation of privilege | High • A regular member administers users | Check platform role server-side for every admin operation. Expect 403 for a member and verify no mutation. |

## [Group](../services/group-service) • membership, invites and ownership

Review GroupService, InviteService, AdminGroupService and GroupGrpcService.

| STRIDE | Priority and risk | Required control and verification |
| --- | --- | --- |
| Spoofing | High • Invite acceptance binds to another account | Derive the recipient from verified identity and enforce invitation scope. Confirm a different account cannot claim a targeted invite. |
| Tampering | High • Concurrent transfers leave inconsistent ownership | Serialize transfer and enforce one owner. Race two transfers and verify a single valid committed result. |
| Repudiation | Medium • A disputed removal lacks an accountable actor | Audit membership and role transitions. Verify actor, target, group and time against the resulting state. |
| Information disclosure | High • Cached membership exposes private groups after removal | Invalidate membership decisions and notify downstream services. Verify a former member loses list and stream access. |
| Denial of service | Medium • Invite fan-out overwhelms notification delivery | Limit pending invitations, deduplicate sends and bound queues. Check repeated submissions produce bounded work. |
| Elevation of privilege | High • A moderator transfers ownership | Require the current owner for owner-only changes. A moderator request must fail without changing roles. |

## [Call](../services/call-service) • room grants and call lifecycle

Review CallLifecycleService, CallAutoEndService, CallGrpcService and LiveKit configuration.

| STRIDE | Priority and risk | Required control and verification |
| --- | --- | --- |
| Spoofing | High • Room participant identity differs from the authenticated user | Mint grants from verified identity. Verify the room identity matches the subject and expires as configured. |
| Tampering | High • A late event reopens an ended call | Validate event source and monotonic state transitions. Deliver duplicate terminal events and verify the final state. |
| Repudiation | Medium • Call termination lacks attribution | Record the initiator or scheduler, call ID and cause. Reconcile manual and automatic endings. |
| Information disclosure | High • A removed user keeps receiving media | Recheck group membership and disconnect revoked participants. Verify no further media or replacement grants. |
| Denial of service | High • Abandoned rooms retain media capacity | Apply participant caps, timeouts and reconciliation. Verify empty rooms close after the policy deadline. |
| Elevation of privilege | High • A listener gains publishing or moderation rights | Restrict LiveKit grants by role and room. Check a listener cannot publish or remove participants. |

## [Media](../services/media-service) • albums, photos and object storage

Review src/albums, src/photos, src/security and src/minio.js.

| STRIDE | Priority and risk | Required control and verification |
| --- | --- | --- |
| Spoofing | High • A photo is attributed to another uploader | Bind uploader identity to the trusted request context. Check the stored owner after upload. |
| Tampering | High • A replacement object changes another album | Generate scoped object keys and verify object metadata. Confirm identical filenames in two groups remain independent. |
| Repudiation | Medium • Album deletion cannot be traced | Audit deletion and object cleanup with one correlation ID. Compare both records after a test deletion. |
| Information disclosure | High • Shared links or embedded GPS data outlive consent | Keep buckets private, limit signed URL lifetime and remove sensitive metadata. Check expiry and inspect a synthetic photo. |
| Denial of service | High • Oversized uploads consume memory or storage | Enforce streamed byte, pixel and quota limits. Verify rejection at the configured boundary and removal of partial objects. |
| Elevation of privilege | High • A viewer deletes a contributor's photos | Authorize object-level changes. Verify an ordinary viewer cannot delete or move another member's upload. |

## [Events](../services/events-service) • schedules, attendance and linked calls

Review EventService, EventCallService, EventRuleService and EventsGrpcService.

| STRIDE | Priority and risk | Required control and verification |
| --- | --- | --- |
| Spoofing | Medium • A member submits another person's RSVP | Derive attendee identity from the principal. Verify only the caller's attendance changes. |
| Tampering | High • Concurrent edits corrupt event time or capacity | Validate time ranges and serialize capacity changes. Check two requests for the last seat cannot overbook. |
| Repudiation | Medium • A cancellation lacks history | Persist organizer, reason, time and event version. Correlate notifications with the committed change. |
| Information disclosure | High • Private venue or guest list is exposed | Check membership on detail and list reads. Confirm a former member cannot retrieve either. |
| Denial of service | Medium • Duplicate reminders saturate workers | Deduplicate scheduled work and cap retries. Reprocess one event and verify a single reminder per recipient. |
| Elevation of privilege | High • An attendee starts a restricted event call | Reauthorize organizer privileges and linked group at grant time. Reject unauthorized starts without creating a room. |

## [Location](../services/location-service) • consent, coordinates and WebSocket feeds

Review ShareService, PositionService, LocationSocket and rule resolution. Recheck map reads when C-13 is integrated.

| STRIDE | Priority and risk | Required control and verification |
| --- | --- | --- |
| Spoofing | High • A position is attributed to another sharer | Match the active share and user before accepting coordinates. Verify a second member cannot update the owner's marker. |
| Tampering | High • A late update restores a stopped share | Serialize lifecycle checks and enforce expiry in storage and delivery. Race stop and update and confirm no marker survives. |
| Repudiation | Medium • Consent start or stop cannot be established | Record share ID, actor, lifecycle timestamps and reason without coordinates. Reconstruct a test session from audit records. |
| Information disclosure | High • A former member receives live coordinates | Recheck membership and revocation during streaming. Verify removal, logout and expiry terminate access and stale cache entries disappear. |
| Denial of service | High • Bursts delay delivery or exhaust socket queues | Bound admission and subscriber queues. Run TC-LOC-06 with 500 senders and separately test a slow consumer. Require all 500 deliveries and p95 below three seconds. |
| Elevation of privilege | High • Local rules override a mandatory sharing restriction | Authorize scoped rule changes and test effective organization, region and global policy. Verify disabled sharing blocks reads and writes. |

## [Expense](../services/expense-service) • shared expenses, balances and settlements

Review src/expenses, src/balances, src/rules and src/security.

| STRIDE | Priority and risk | Required control and verification |
| --- | --- | --- |
| Spoofing | High • An entry misrepresents who confirmed a payment | Bind confirmation to an authorized participant. Check another member cannot confirm on their behalf. |
| Tampering | High • Rounding or duplicate submissions distort totals | Validate currency and exact minor-unit totals in one transaction. Verify split sums and retry idempotency. |
| Repudiation | High • A disputed adjustment erases previous balances | Preserve an append-only adjustment history. Recalculate balances from recorded changes and compare. |
| Information disclosure | High • Cross-group debt details appear in summaries | Scope all queries and caches to authorized groups. Confirm a member of one group cannot read another group's ledger. |
| Denial of service | Medium • Large split lists monopolize balance computation | Limit participants, paginate history and bound recalculation. Verify maximum-size entries leave unrelated reads responsive. |
| Elevation of privilege | High • A participant changes group accounting policy | Separate expense creation and rule administration. Confirm an ordinary contributor cannot change limits or settle unrelated debts. |

## Review and follow-up

1. **Before release** — Auth and Location maintainers should resolve the critical and high image findings and repeat C-19. Gateway maintainers should review both low-risk header alerts on the deployment hostname.
2. **Before enabling private groups** — service owners should test removal during an active call, share, file download and ledger session. Record the time to denial and the maximum residual lifetime of existing grants.
3. **Before capacity sign-off** — record machine resources, concurrency, dropped work and latency, including failed runs. Test dependency outages and recovery separately from the success benchmark.
4. **At each boundary change** — update this model when adding a route, role, storage location, token type or downstream service. Link test evidence or an explicit risk decision with owner and review date. Keep credentials, real coordinates and personal data out of the record.
