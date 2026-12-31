package com.circleup.group.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.circleup.common.rules.RuleScope;
import com.circleup.common.rules.RuleSet;
import com.circleup.group.blocks.UserBlockService;
import com.circleup.group.group.CreateGroupRequest;
import com.circleup.group.group.GroupMemberEntity;
import com.circleup.group.group.GroupMemberRepository;
import com.circleup.group.group.GroupResponse;
import com.circleup.group.group.GroupRole;
import com.circleup.group.group.GroupService;
import com.circleup.group.group.GrpcAuthUserProfileLookup;
import com.circleup.group.group.UpdateGroupRequest;
import com.circleup.group.grpc.GroupGrpcService;
import com.circleup.group.invites.CreateInviteRequest;
import com.circleup.group.invites.InviteChannel;
import com.circleup.group.invites.InviteResponse;
import com.circleup.group.invites.InviteService;
import com.circleup.group.moderation.GroupBanDto;
import com.circleup.group.moderation.GroupJoinRequestDto;
import com.circleup.group.moderation.GroupJoinRequestStatus;
import com.circleup.group.moderation.GroupModerationService;
import com.circleup.group.moderation.MuteMemberRequest;
import com.circleup.group.permissions.GroupAccessMode;
import com.circleup.group.permissions.GroupPermissionsCache;
import com.circleup.group.permissions.GroupPermissionsDto;
import com.circleup.group.permissions.GroupPermissionsService;
import com.circleup.group.permissions.UpdateGroupPermissionsRequest;
import com.circleup.proto.group.GetChatMemberAccessRequest;
import com.circleup.proto.group.GetChatMemberAccessResponse;
import com.circleup.proto.group.GetGroupPermissionsRequest;
import com.circleup.proto.group.GetGroupPermissionsResponse;
import com.circleup.proto.group.IsBlockedRequest;
import com.circleup.proto.group.IsBlockedResponse;
import com.circleup.proto.group.SharesGroupRequest;
import com.circleup.proto.group.SharesGroupResponse;
import io.grpc.stub.StreamObserver;
import java.util.concurrent.atomic.AtomicReference;
import com.circleup.group.rules.AuditLogEntity;
import com.circleup.group.rules.AuditLogRepository;
import com.circleup.group.rules.RuleResponse;
import com.circleup.group.rules.RulesService;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

/**
 * Verifies Flyway {@code V1__init_group_schema.sql}, Hibernate {@code ddl-auto: validate},
 * {@link RulesService} (PostgreSQL + Redis cache + {@code audit_log}), and {@link GroupService}
 * end-to-end against real PostgreSQL 16 and Redis 7 containers.
 */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.NONE,
        properties = "circleup.grpc.enabled=false"
)
@Testcontainers(disabledWithoutDocker = true)
class GroupServiceIntegrationTest {

    @Container
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:16-alpine");

    @Container
    static final GenericContainer<?> REDIS = new GenericContainer<>("redis:7-alpine").withExposedPorts(6379);

    @DynamicPropertySource
    static void containerProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.data.redis.host", REDIS::getHost);
        registry.add("spring.data.redis.port", () -> REDIS.getMappedPort(6379));
    }

    @Autowired
    private RulesService rulesService;

    @Autowired
    private GroupService groupService;

    @Autowired
    private GroupMemberRepository groupMemberRepository;

    @Autowired
    private GroupGrpcService groupGrpcService;

    @Autowired
    private GroupPermissionsService groupPermissionsService;

    @Autowired
    private GroupModerationService groupModerationService;

    @Autowired
    private InviteService inviteService;

    @Autowired
    private UserBlockService userBlockService;

    @Autowired
    private AuditLogRepository auditLogRepository;

    @Autowired
    private StringRedisTemplate redisTemplate;

    @MockitoBean
    private GrpcAuthUserProfileLookup grpcAuthUserProfileLookup;

    @BeforeEach
    void flushRedis() {
        org.mockito.Mockito.when(grpcAuthUserProfileLookup.getAccountCreatedAt(org.mockito.ArgumentMatchers.any()))
                .thenReturn(java.time.Instant.parse("2025-01-01T00:00:00Z"));
        org.mockito.Mockito.when(grpcAuthUserProfileLookup.findDisplayNames(org.mockito.ArgumentMatchers.any()))
                .thenReturn(java.util.Map.of());
        org.mockito.Mockito.when(grpcAuthUserProfileLookup.findAvatarUrls(org.mockito.ArgumentMatchers.any()))
                .thenReturn(java.util.Map.of());
        redisTemplate.execute((RedisCallback<Void>) connection -> {
            connection.serverCommands().flushDb();
            return null;
        });
    }

    @Test
    void rulesPrecedenceCachingAndAuditLogWorkEndToEnd() {
        RuleResponse global = rulesService.getRules(RuleScope.GLOBAL, null);
        assertThat(global.rules()).isEqualTo(RuleSet.DEFAULT);

        UUID adminId = UUID.randomUUID();
        rulesService.updateRules(
                RuleScope.REGION,
                "EU",
                RuleSet.builder().minAge(16).maxImageMb(5).build(),
                adminId
        );
        RuleResponse orgRule = rulesService.updateRules(
                RuleScope.ORG,
                "org-int-1",
                RuleSet.builder().maxGroupSize(25).minAge(18).build(),
                adminId
        );

        RuleSet effective = rulesService.getEffectiveRules("org-int-1", "EU");
        assertThat(effective).isEqualTo(new RuleSet(2, 25, 18, 120, 5, 8));

        // Update ORG rules -> invalidates Redis cache and records audit_log before/after state
        rulesService.updateRules(
                RuleScope.ORG,
                "org-int-1",
                RuleSet.builder().maxGroupSize(30).minAge(18).build(),
                adminId
        );

        RuleSet refreshed = rulesService.getEffectiveRules("org-int-1", "EU");
        assertThat(refreshed.maxGroupSize()).isEqualTo(30);

        List<AuditLogEntity> auditEntries = auditLogRepository.findByEntityTypeAndEntityIdOrderByCreatedAtDesc(
                "RULES",
                orgRule.id()
        );
        assertThat(auditEntries).hasSize(2);
        assertThat(auditEntries.get(0).getAction()).isEqualTo("RULE_UPDATED");
        assertThat(auditEntries.get(0).getBeforeState()).containsEntry("version", 1);
        assertThat(auditEntries.get(0).getAfterState()).containsEntry("version", 2);
    }

    @Test
    void groupCrudAndOwnershipWorkEndToEnd() {
        UUID ownerId = UUID.randomUUID();
        UUID otherUserId = UUID.randomUUID();

        GroupResponse created = groupService.createGroup(
                new CreateGroupRequest("Integration Circle", "Desc", Map.of("region", "EU")),
                ownerId
        );
        assertThat(created.memberCount()).isEqualTo(1L);

        Page<GroupResponse> listed = groupService.listGroups(ownerId, PageRequest.of(0, 10));
        assertThat(listed.getTotalElements()).isEqualTo(1L);
        assertThat(listed.getContent().get(0).id()).isEqualTo(created.id());

        GroupResponse updated = groupService.updateGroup(
                created.id(),
                new UpdateGroupRequest("Renamed Circle", null, null),
                ownerId
        );
        assertThat(updated.name()).isEqualTo("Renamed Circle");

        assertThatThrownBy(() -> groupService.deleteGroup(created.id(), otherUserId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.PERMISSION_DENIED);

        groupService.deleteGroup(created.id(), ownerId);

        assertThatThrownBy(() -> groupService.getGroup(created.id()))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.NOT_FOUND);
    }

    @Test
    void sharesGroupReflectsSharedMembershipInPostgres() {
        UUID ownerId = UUID.randomUUID();
        UUID memberId = UUID.randomUUID();
        UUID outsiderId = UUID.randomUUID();

        GroupResponse created = groupService.createGroup(
                new CreateGroupRequest("Shared Circle", "Desc", Map.of()),
                ownerId
        );
        groupMemberRepository.save(new GroupMemberEntity(created.id(), memberId, GroupRole.MEMBER));

        assertThat(callSharesGroup(ownerId, memberId)).isTrue();
        assertThat(callSharesGroup(memberId, ownerId)).isTrue();
        assertThat(callSharesGroup(ownerId, outsiderId)).isFalse();

        groupService.removeMember(created.id(), memberId, ownerId);
        assertThat(callSharesGroup(ownerId, memberId)).isFalse();
    }

    @Test
    void silentBlocksPersistAndSyncThroughGrpcInPostgres() {
        UUID blocker = UUID.randomUUID();
        UUID blocked = UUID.randomUUID();

        assertThat(userBlockService.blockUser(blocker, blocked)).isTrue();
        assertThat(userBlockService.blockUser(blocker, blocked)).isFalse();
        assertThat(userBlockService.isBlockedBy(blocker, blocked)).isTrue();
        assertThat(userBlockService.isBlockedBy(blocked, blocker)).isFalse();
        assertThat(userBlockService.listBlockedUsers(blocker))
                .extracting(item -> item.userId())
                .containsExactly(blocked);
        assertThat(userBlockService.listBlockedUsers(blocked)).isEmpty();

        IsBlockedResponse grpcBlocked = callIsBlocked(blocker, blocked);
        assertThat(grpcBlocked.getBlocked()).isTrue();
        assertThat(grpcBlocked.getBlockedByA()).isTrue();
        assertThat(grpcBlocked.getBlockedByB()).isFalse();

        userBlockService.unblockUser(blocker, blocked);
        assertThat(userBlockService.isBlockedBy(blocker, blocked)).isFalse();
        assertThat(callIsBlocked(blocker, blocked).getBlocked()).isFalse();
    }

    @Test
    void groupPermissionsPersistCacheAndSyncThroughGrpcInPostgres() {
        UUID ownerId = UUID.randomUUID();
        UUID memberId = UUID.randomUUID();
        GroupResponse created = groupService.createGroup(
                new CreateGroupRequest("Permissions Group", "Owner rules", Map.of()),
                ownerId
        );
        groupMemberRepository.save(new GroupMemberEntity(created.id(), memberId, GroupRole.MEMBER));

        GroupPermissionsDto defaults = groupPermissionsService.getPermissions(created.id(), memberId);
        assertThat(defaults.sendMessagesMode()).isEqualTo(GroupAccessMode.OWNER_ONLY);
        assertThat(defaults.editInfoMode()).isEqualTo(GroupAccessMode.OWNER_ONLY);
        assertThat(defaults.inviteMembersMode()).isEqualTo(GroupAccessMode.OWNER_ONLY);
        assertThat(redisTemplate.opsForValue().get(GroupPermissionsCache.cacheKey(created.id()))).isNotBlank();

        assertThatThrownBy(() -> groupPermissionsService.updatePermissions(
                created.id(),
                new UpdateGroupPermissionsRequest(GroupAccessMode.EVERYONE, null, null, null, null, null, null, null, null, null),
                memberId
        )).isInstanceOf(StatusRuntimeException.class)
                .satisfies(ex -> assertThat(((StatusRuntimeException) ex).getStatus().getCode())
                        .isEqualTo(Status.Code.PERMISSION_DENIED));

        GroupPermissionsDto updated = groupPermissionsService.updatePermissions(
                created.id(),
                new UpdateGroupPermissionsRequest(
                        GroupAccessMode.EVERYONE,
                        GroupAccessMode.OWNER_ONLY,
                        GroupAccessMode.EVERYONE,
                        true,
                        false,
                        true,
                        false,
                        true,
                        null,
                        30
                ),
                ownerId
        );
        assertThat(updated.sendMessagesMode()).isEqualTo(GroupAccessMode.EVERYONE);
        assertThat(updated.slowModeSeconds()).isEqualTo(30);

        GetGroupPermissionsResponse grpc = callGetGroupPermissions(created.id());
        assertThat(grpc.getSendMessagesMode()).isEqualTo("EVERYONE");
        assertThat(grpc.getInviteMembersMode()).isEqualTo("EVERYONE");
        assertThat(grpc.getApproveNewMembers()).isTrue();
        assertThat(grpc.getAllowMemberMedia()).isFalse();
        assertThat(grpc.getAllowMemberVoice()).isFalse();
        assertThat(grpc.getSlowModeSeconds()).isEqualTo(30);
    }

    @Test
    void moderationBansJoinApprovalsAndMutesPersistAndSyncOverGrpcInPostgres() {
        UUID ownerId = UUID.randomUUID();
        UUID applicantId = UUID.randomUUID();
        GroupResponse group = groupService.createGroup(
                new CreateGroupRequest("Moderation PG", "Flyway V7/V8", Map.of()),
                ownerId
        );
        groupPermissionsService.updatePermissions(
                group.id(),
                new UpdateGroupPermissionsRequest(
                        GroupAccessMode.EVERYONE, null, null, true, true, true, true, true, null, 15),
                ownerId
        );

        InviteResponse link = inviteService.createInvite(
                group.id(), new CreateInviteRequest(InviteChannel.LINK, null, null, null, null), ownerId);
        InviteResponse acceptedPending = inviteService.acceptInvite(
                link.token(), applicantId, java.time.Instant.parse("2025-01-01T00:00:00Z"), null, null);
        assertThat(acceptedPending.pendingApproval()).isTrue();

        List<GroupJoinRequestDto> pendingList = groupModerationService.listJoinRequests(group.id(), ownerId);
        assertThat(pendingList).hasSize(1);
        GroupJoinRequestDto approved = groupModerationService.approveJoinRequest(
                group.id(), pendingList.get(0).id(), ownerId);
        assertThat(approved.status()).isEqualTo(GroupJoinRequestStatus.APPROVED);

        groupModerationService.muteMember(group.id(), applicantId, new MuteMemberRequest(1800, false), ownerId);
        GetChatMemberAccessResponse mutedAccess = callGetChatMemberAccess(group.id(), applicantId);
        assertThat(mutedAccess.getIsMember()).isTrue();
        assertThat(mutedAccess.getChatMuted()).isTrue();
        assertThat(mutedAccess.getSlowModeSeconds()).isEqualTo(15);

        groupModerationService.unmuteMember(group.id(), applicantId, ownerId);
        GetChatMemberAccessResponse unmutedAccess = callGetChatMemberAccess(group.id(), applicantId);
        assertThat(unmutedAccess.getChatMuted()).isFalse();

        GroupBanDto ban = groupModerationService.banMember(group.id(), applicantId, "Spam", ownerId);
        assertThat(ban.userId()).isEqualTo(applicantId);
        assertThat(callGetChatMemberAccess(group.id(), applicantId).getIsMember()).isFalse();
        assertThatThrownBy(() -> inviteService.acceptInvite(
                link.token(), applicantId, java.time.Instant.parse("2025-01-01T00:00:00Z"), null, null))
                .isInstanceOf(StatusRuntimeException.class)
                .satisfies(ex -> assertThat(((StatusRuntimeException) ex).getStatus().getCode())
                        .isEqualTo(Status.Code.PERMISSION_DENIED));

        groupModerationService.unbanMember(group.id(), applicantId, ownerId);
        assertThat(groupModerationService.listBans(group.id(), ownerId)).isEmpty();
    }

    private GetChatMemberAccessResponse callGetChatMemberAccess(UUID groupId, UUID userId) {
        AtomicReference<GetChatMemberAccessResponse> responseRef = new AtomicReference<>();
        AtomicReference<Throwable> errorRef = new AtomicReference<>();
        groupGrpcService.getChatMemberAccess(
                GetChatMemberAccessRequest.newBuilder()
                        .setGroupId(groupId.toString())
                        .setUserId(userId.toString())
                        .build(),
                new StreamObserver<>() {
                    @Override
                    public void onNext(GetChatMemberAccessResponse value) {
                        responseRef.set(value);
                    }

                    @Override
                    public void onError(Throwable t) {
                        errorRef.set(t);
                    }

                    @Override
                    public void onCompleted() {
                    }
                }
        );
        assertThat(errorRef.get()).isNull();
        return responseRef.get();
    }

    private GetGroupPermissionsResponse callGetGroupPermissions(UUID groupId) {
        AtomicReference<GetGroupPermissionsResponse> responseRef = new AtomicReference<>();
        AtomicReference<Throwable> errorRef = new AtomicReference<>();
        groupGrpcService.getGroupPermissions(
                GetGroupPermissionsRequest.newBuilder().setGroupId(groupId.toString()).build(),
                new StreamObserver<>() {
                    @Override
                    public void onNext(GetGroupPermissionsResponse value) {
                        responseRef.set(value);
                    }

                    @Override
                    public void onError(Throwable t) {
                        errorRef.set(t);
                    }

                    @Override
                    public void onCompleted() {
                    }
                }
        );
        assertThat(errorRef.get()).isNull();
        return responseRef.get();
    }

    private IsBlockedResponse callIsBlocked(UUID userA, UUID userB) {
        AtomicReference<IsBlockedResponse> responseRef = new AtomicReference<>();
        AtomicReference<Throwable> errorRef = new AtomicReference<>();
        groupGrpcService.isBlocked(
                IsBlockedRequest.newBuilder()
                        .setUserA(userA.toString())
                        .setUserB(userB.toString())
                        .build(),
                new StreamObserver<>() {
                    @Override
                    public void onNext(IsBlockedResponse value) {
                        responseRef.set(value);
                    }

                    @Override
                    public void onError(Throwable t) {
                        errorRef.set(t);
                    }

                    @Override
                    public void onCompleted() {
                    }
                }
        );
        assertThat(errorRef.get()).isNull();
        return responseRef.get();
    }

    private boolean callSharesGroup(UUID userA, UUID userB) {
        AtomicReference<SharesGroupResponse> responseRef = new AtomicReference<>();
        AtomicReference<Throwable> errorRef = new AtomicReference<>();
        groupGrpcService.sharesGroup(
                SharesGroupRequest.newBuilder()
                        .setUserA(userA.toString())
                        .setUserB(userB.toString())
                        .build(),
                new StreamObserver<>() {
                    @Override
                    public void onNext(SharesGroupResponse value) {
                        responseRef.set(value);
                    }

                    @Override
                    public void onError(Throwable t) {
                        errorRef.set(t);
                    }

                    @Override
                    public void onCompleted() {
                    }
                }
        );
        assertThat(errorRef.get()).isNull();
        return responseRef.get().getSharesGroup();
    }
}
