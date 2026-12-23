# CircleUp Rules Catalog (`group-service` & `libs/common`)

This catalog documents every configurable rule in `libs/common` and `services/group-service`, including PostgreSQL JSONB schema keys, Spring configuration properties, defaults, validation constraints, precedence rules, and runtime enforcement points.

---

## 1. Precedence & Resolution Model

Effective rules follow strict scope precedence implemented by [`RuleResolver`](../../libs/common/src/main/java/com/circleup/common/rules/RuleResolver.java):

```text
ORG override > REGION override > GLOBAL database rule > RuleSet.DEFAULT (in-memory)
```

1. Non-null fields at higher-precedence scopes override lower-precedence scopes field-by-field (`RuleSet.mergeWithFallback`).
2. `GLOBAL` rules require every `RuleSet` field to be non-null; `REGION` and `ORG` rows may supply partial JSON overrides.
3. Database storage (`rules` table in `V1__init_group_schema.sql`) enforces:
   - `scope IN ('GLOBAL', 'REGION', 'ORG')`
   - `GLOBAL` must have `scope_id IS NULL`; `REGION` and `ORG` must have non-blank `scope_id`
   - `UNIQUE NULLS NOT DISTINCT (scope, scope_id)` and `version >= 1`
4. Every update (`PUT /api/admin/rules`) records `before_state` and `after_state` in `audit_log` (`RULE_CREATED` / `RULE_UPDATED`) and triggers `RedisRulesCacheInvalidator` to evict affected cache entries (`circleup:rules:*`).

---

## 2. Scoped `RuleSet` Fields (Stored in `rules.rules` JSONB)

Defined in [`RuleSet.java`](../../libs/common/src/main/java/com/circleup/common/rules/RuleSet.java) and seeded in [`V1__init_group_schema.sql`](../../services/group-service/src/main/resources/db/migration/V1__init_group_schema.sql).

| JSON Key / Property | Type | Default (`GLOBAL` Seed & `RuleSet.DEFAULT`) | Validation Bounds | Returned via gRPC (`GetRules`) | Enforcement & Consumers |
|---|---|---|---|---|---|
| `minGroupSize` | `Integer` | `2` | Must be `> 0`; when present alongside `maxGroupSize`, `minGroupSize <= maxGroupSize` | No (`maxGroupSize` returned in join rules; full `RuleSet` returned via `/api/rules/effective`) | `RuleSet` validation; platform group sizing baseline |
| `maxGroupSize` | `Integer` | `50` | Must be `> 0` and `>= minGroupSize` | Read by `RulesService.getEffectiveJoinRules(orgId, regionId)` | **`InviteService.acceptInvite` (`FR-GRP-05`)**: rejects acceptance with `FAILED_PRECONDITION` (`400`) when `memberCount >= maxGroupSize` |
| `minAge` | `Integer` | `13` | Must be `> 0`; when present alongside `maxAge`, `minAge <= maxAge` | Used by `auth-service` (`AuthService.GetRules`) | Minimum user age in years exposed via `/api/rules/effective` & `RuleResolver` |
| `maxAge` | `Integer` | `120` | Must be `> 0` and `>= minAge` | Used by `auth-service` (`AuthService.GetRules`) | Maximum user age in years exposed via `/api/rules/effective` & `RuleResolver` |
| `maxImageMb` | `Integer` | `10` | Must be `> 0` | Baseline global media cap alongside `media-service` rules (`R-MED-2`) | Exposed via `/api/rules/effective` & `RuleResolver` |
| `maxCallUsers` | `Integer` | `8` | Must be `> 0` | Baseline global call cap alongside `call-service` rules (`R-CALL-2`) | Exposed via `/api/rules/effective` & `RuleResolver` |

---

## 3. Group Service Join & Cache Policy Properties (`application.properties`)

Configured in [`services/group-service/src/main/resources/application.properties`](../../services/group-service/src/main/resources/application.properties) and [`infra/compose/group.compose.yml`](../../infra/compose/group.compose.yml).

| Spring Property | Env Var | Type | Default | Validation Bounds | Enforcement Point |
|---|---|---|---|---|---|
| `circleup.rules.min-account-age` | `GROUP_MIN_ACCOUNT_AGE` | `Duration` (ISO-8601) | `PT24H` (`24` hours) | Must not be negative (`minAccountAge.isNegative()` rejected in `RulesService`) | **`InviteService.acceptInvite` (`FR-GRP-05`)**: rejects accept (`FAILED_PRECONDITION`, `400`) if `Duration.between(userAccountCreatedAt, now) < minAccountAge` (`PT0S` used only in synthetic smoke tests) |
| `circleup.rules.max-groups-per-user` | `GROUP_MAX_GROUPS_PER_USER` | `int` | `20` | Must be `>= 1` | **`InviteService.acceptInvite` (`FR-GRP-05`)**: rejects accept (`FAILED_PRECONDITION`, `400`) if `groupMemberRepository.countByUserId(userId) >= maxGroupsPerUser` |
| `circleup.rules.cache-ttl` | `GROUP_RULES_CACHE_TTL` | `Duration` (ISO-8601) | `PT15M` (`15` minutes) | Positive `Duration` (`> 0`, enforced in `RedisRulesCache`) | `RedisRulesCache` TTL for cached `circleup:rules:*` resolved entries |
| `circleup.group.member-cache-ttl` | `GROUP_MEMBER_CACHE_TTL` | `Duration` (ISO-8601) | `PT15M` (`15` minutes) | Positive `Duration` (`> 0`, enforced in `GroupMemberCache`) | Redis Set TTL for `circleup:group:<groupId>:members` (`SADD`/`expire`) |
| `circleup.notifications.redis-channel` | `GROUP_NOTIFICATIONS_CHANNEL` | `String` | `circleup:notifications` | Non-blank string | Pub/Sub channel connecting `RedisNotificationPublisher` and `NotificationMessagingConfig` / `RedisNotificationSubscriber` |
| `circleup.cleanup.enabled` | `CIRCLEUP_CLEANUP_ENABLED` | `boolean` | `true` | Boolean | Toggles downstream cleanup gRPC calls in `GrpcGroupCleanupClient` (`StopUserShares`, `DeleteGroupMedia`, `CancelGroupEvents`) |
| `circleup.cleanup.deadline` | `GROUP_CLEANUP_GRPC_DEADLINE` | `Duration` | `PT5S` | Positive `Duration` | Per-RPC deadline for best-effort cleanup calls on member remove/leave or group deletion |

---

## 4. Built-In Domain Bounds (Service Validation Constants)

| Domain / Class | Constraint / Constant | Value / Bound | Enforcement |
|---|---|---|---|
| **Group Name** (`GroupEntity`, `CreateGroupRequest`, `UpdateGroupRequest`) | Non-blank length | `1`–`120` chars | Bean Validation `@Size(max = 120)` + `GroupService.requireNonBlankName` (`400 Bad Request`) |
| **Pagination** (`GroupController`, `InviteController`, `NotificationController`, `ReportController`, `AdminControllerSupport`) | `page` / `size` | `page >= 0`, `1 <= size <= 100` | Throws `IllegalArgumentException` -> `400 ApiError` |
| **Invite Expiration** (`InviteService`) | `DEFAULT_INVITE_TTL` / `MAX_INVITE_TTL_HOURS` | Default `7 days` (`P7D`); explicit `expiresInHours` `1`–`8760` (`24 * 365`); `expiresAt` strictly future | Rejects specifying both `expiresAt` and `expiresInHours` (`400 Bad Request`) |
| **Notification Text** (`NotificationService`) | `MAX_TITLE_LENGTH` / `MAX_TYPE_LENGTH` | Title `<= 255` chars; Type `<= 64` chars | Blank or oversized fields throw `IllegalArgumentException` (`400` REST / `INVALID_ARGUMENT` gRPC) |
| **Moderation Report** (`ReportEntity`, `ReportService`) | Reason length & state | Reason non-blank `<= 128` chars; status in `{OPEN, IN_REVIEW, RESOLVED, DISMISSED}` | Validated in `CreateReportRequest` & `ReportService` |
| **Group Freeze** (`AdminGroupService`, `GroupService`, `InviteService`) | `groups.frozen` boolean | Active (`false`) required for non-admin updates, invite creation, invite acceptance, member removal, and ownership transfer | Blocks mutation with `FAILED_PRECONDITION` (`400`); duplicate freeze or premature unfreeze returns `ABORTED` (`409`) |
