# CircleUp User Stories — Group Service, Invites, Notifications & Admin

These user stories cover Group Service functional requirements **`FR-GRP-01` through `FR-GRP-12`** and their corresponding web workflows in `frontend/web`.

---

## 1. Core Group Lifecycle (`FR-GRP-01`, `FR-GRP-02`)

### US-GRP-01: Create a Group (`FR-GRP-01`)
- **As an** authenticated user,
- **I want to** create a new group with a name, optional description, and optional metadata (`orgId`, `region`),
- **So that** I can organize friends or teammates into a shared CircleUp space.
- **Acceptance Criteria:**
  - `POST /api/groups` (`POST /api/v1/groups` via APISIX) trims and requires a non-blank name (max 120 chars).
  - Creating the group atomically inserts both the `groups` row and an `OWNER` row for the creator in `group_members` (`201 Created`).
  - `frontend/web` provides a validated `GroupFormModal` from `GroupsListPage` and navigates or refreshes on success.

### US-GRP-02: Browse, Search, Update & Delete Groups (`FR-GRP-02`)
- **As a** group member or owner,
- **I want to** search/paginate my groups, view group details and members, edit my group metadata, or delete a group I own,
- **So that** I can keep group information current or retire unused groups.
- **Acceptance Criteria:**
  - `GET /api/groups` supports `page`, `size` (1–100), `sortBy` (`createdAt`, `updatedAt`, `name`), `sortDir` (`asc`/`desc`), and case-insensitive `search`.
  - `GET /api/groups/{groupId}` returns `404 ApiError` if missing; `GET /api/groups/{groupId}/members` enforces group membership (`403` otherwise).
  - `PUT` / `PATCH /api/groups/{groupId}` and `DELETE /api/groups/{groupId}` require group `OWNER` (`403` otherwise); edits fail if the group is frozen (`400` `FAILED_PRECONDITION`).
  - Deleting a group invalidates `GroupMemberCache` (`DEL`) and triggers downstream `GroupCleanupClient.cleanupDeletedGroup`.

---

## 2. Invitations & Onboarding (`FR-GRP-03` to `FR-GRP-06`)

### US-GRP-03: Create & Share Invites (`FR-GRP-03`)
- **As a** group owner or admin,
- **I want to** create expiring invites via `LINK`, `EMAIL`, or `PHONE`,
- **So that** people can join my group through their preferred channel.
- **Acceptance Criteria:**
  - Requires `OWNER` or `ADMIN` role (`403` otherwise) and rejects frozen groups (`400`).
  - Normalizes `EMAIL` (lowercase trimmed) and `PHONE` (E.164), rejects `contact`/`inviteeUserId` on `LINK`, blocks self-invites (`400`), and blocks inviting existing members (`409 Conflict`).
  - Enforces mutual exclusion and bounds on `expiresAt` vs `expiresInHours` (1 to `8760` hours; default 7 days).
  - `InviteSheetModal` supports creating and copying share links (`/invites/{token}`).
  - A `LINK` invite lets any number of people join until it expires or is revoked. An `EMAIL` or `PHONE` invite is for one
    person: the account that uses the contact gets a `GROUP_INVITE` notification and sees it in its invites. No email or text
    message is sent, and the inviter is not told whether there is such an account.

### US-GRP-04: Preview, List & Cancel Invites (`FR-GRP-04`)
- **As an** invite recipient or group owner/admin,
- **I want to** preview public group info by invite token, view my received invites or a group's invite list, and revoke pending invites,
- **So that** recipients see context before joining and admins can withdraw stale invitations.
- **Acceptance Criteria:**
  - `GET /api/invites/{token}` is publicly accessible via `GroupSecurityConfig`, redacts contact/inviter details, and computes effective `EXPIRED` status against UTC clock.
  - `GET /api/invites` lists invites addressed to the current user (`status` filter supported); `GET /api/groups/{groupId}/invites` requires `OWNER`/`ADMIN`.
  - `DELETE /api/groups/{groupId}/invites/{inviteId}` revokes `PENDING` invites (`REVOKED`) and rejects non-pending/expired invites (`400`).

### US-GRP-05: Accept Invite with Rule Enforcement (`FR-GRP-05`)
- **As an** invited user,
- **I want to** accept a pending invite via token or invite ID,
- **So that** I become a member of the group when all platform and org rules are satisfied.
- **Acceptance Criteria:**
  - Resolves effective rules (`ORG > REGION > GLOBAL`) from `RulesService.getEffectiveJoinRules(orgId, regionId)`.
  - Enforces: recipient match (`403`), pending & unexpired status (`400`), unfrozen group (`400`), non-duplicate member (`409`), group count `< maxGroupSize`, account age `>= minAccountAge`, and user's group count `< maxGroupsPerUser`.
  - Atomically marks an invite for one person `ACCEPTED` (a `LINK` invite stays `PENDING`), inserts `MEMBER` row into `group_members`, and warms `GroupMemberCache` (`SADD`).
  - `InviteAcceptPage` displays actionable `ApiError` rule failure explanations.

### US-GRP-06: Decline Invite (`FR-GRP-06`)
- **As an** invited user,
- **I want to** decline a pending invitation,
- **So that** I can dismiss unwanted group invitations cleanly.
- **Acceptance Criteria:**
  - `POST /api/invites/{tokenOrId}/decline` verifies recipient ownership (`403`), rejects creators declining their own invites (`403`), enforces `PENDING` state (`400`), sets status `DECLINED`, and writes no `group_members` row.

---

## 3. Membership Lifecycle (`FR-GRP-07` to `FR-GRP-09`)

### US-GRP-07: Remove a Member (`FR-GRP-07`)
- **As a** group owner or admin,
- **I want to** remove a non-owner member from the group,
- **So that** inactive or disruptive members lose access to group resources.
- **Acceptance Criteria:**
  - `DELETE /api/groups/{groupId}/members/{userId}` requires `OWNER`/`ADMIN` (`403`), blocks frozen groups (`400`), and forbids direct owner removal (`400`).
  - Deletes the membership row, updates Redis (`GroupMemberCache.removeMember`), and triggers `LocationService.StopUserShares(groupId, userId)`.

### US-GRP-08: Transfer Group Ownership (`FR-GRP-08`)
- **As a** group owner,
- **I want to** transfer group ownership to another existing group member,
- **So that** the group can continue operating if I step down.
- **Acceptance Criteria:**
  - `POST /api/groups/{groupId}/transfer` requires current `OWNER` (`403`), blocks frozen groups (`400`), rejects self-transfer (`409`), and verifies target is a member (`404`).
  - Atomically demotes current owner to `ADMIN`, promotes target to `OWNER`, and updates `groups.owner_id`.

### US-GRP-09: Leave a Group (`FR-GRP-09`)
- **As a** non-owner member,
- **I want to** leave a group at any time,
- **So that** I stop receiving updates and sharing live location with that group.
- **Acceptance Criteria:**
  - `POST /api/groups/{groupId}/leave` blocks the current owner until ownership is transferred (`400`), deletes the caller's membership (`404` if not a member), calls `GroupMemberCache.removeMember`, and invokes `LocationService.StopUserShares(groupId, actorId)`.

---

## 4. Real-Time Notifications (`FR-GRP-10`)

### US-GRP-10: Receive Live & Persisted Notifications (`FR-GRP-10`)
- **As a** signed-in CircleUp user,
- **I want to** receive instant WebSocket notifications for group invites, calls, events, and expenses, plus browse/mark them read in my inbox,
- **So that** I never miss activity even if I briefly disconnect.
- **Acceptance Criteria:**
  - `GroupService.NotifyUsers` & `GroupService.NotifyGroup` (`gRPC`) persist rows in `notifications` and publish JSON payloads to Redis Pub/Sub (`circleup:notifications`).
  - Authenticated clients on `/ws/notifications` receive live JSON pushes from `RedisNotificationSubscriber`; missed notifications load from `GET /api/v1/notifications` and unread badge counts via `/unread-count`.
  - Users mark items read via `POST`/`PATCH /api/v1/notifications/{notificationId}/read` or `POST /api/v1/notifications/read-all`.
  - `NotificationBell` & `NotificationsPage` deduplicate WebSocket notifications against REST items.

---

## 5. Moderation, Admin Governance & Scoped Rules (`FR-GRP-11`, `FR-GRP-12`)

### US-GRP-11: Submit & Moderate Abuse Reports (`FR-GRP-11`)
- **As a** CircleUp user or platform administrator,
- **I want** users to report problematic groups or members and admins to triage/resolve the moderation queue,
- **So that** abuse can be reviewed with an auditable trail.
- **Acceptance Criteria:**
  - Users submit reports via `POST /api/v1/reports` (validating non-blank reason, targeting group and/or user) and list their own submissions (`GET /api/v1/reports`).
  - Admins filter reports by `status` (`OPEN`, `IN_REVIEW`, `RESOLVED`, `DISMISSED`) and `groupId` (`GET /api/v1/admin/reports`), inspect details, and transition statuses (`PATCH /api/v1/admin/reports/{id}`, `PUT /api/v1/admin/reports/{id}/status`) recording `audit_log` entries.
  - `AdminReportsSection` provides queue filters and action modals inside `AdminPortalPage`.

### US-GRP-12: Admin Group Inspection, Freeze/Unfreeze, Delete & Rules Management (`FR-GRP-12`)
- **As a** platform administrator (`ADMIN`),
- **I want to** search all groups, inspect report/member counts, freeze or unfreeze a group, force-delete violating groups, and configure `GLOBAL`/`REGION`/`ORG` rules,
- **So that** platform safety policies and limits are consistently enforced and audited.
- **Acceptance Criteria:**
  - `GET /api/v1/admin/groups` supports search + `frozen` filter; `PATCH`/`PUT .../freeze`, `PATCH`/`PUT .../unfreeze`, and `DELETE /api/v1/admin/groups/{groupId}` require `ROLE_ADMIN` (`403` otherwise) and write `audit_log` records.
  - Freezing blocks non-admin group edits, invite creation/acceptance, removals, and transfers until unfrozen; admin delete invalidates `GroupMemberCache` and calls downstream cleanup RPCs.
  - `GET`/`PUT /api/admin/rules` manages scoped rule overrides (`audit_log` + `RedisRulesCacheInvalidator`); `/admin/groups`, `/admin/reports`, and `/admin/rules` are surfaced in `AdminPortalPage`.
