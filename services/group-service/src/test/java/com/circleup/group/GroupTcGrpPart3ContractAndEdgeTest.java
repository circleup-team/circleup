package com.circleup.group;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.hasItem;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.common.error.GlobalExceptionHandler;
import com.circleup.common.rules.RuleContext;
import com.circleup.common.rules.RuleResolver;
import com.circleup.common.rules.RuleScope;
import com.circleup.common.rules.RuleSet;
import com.circleup.common.rules.RulesCache;
import com.circleup.common.security.CurrentUser;
import com.circleup.group.group.GroupController;
import com.circleup.group.group.GroupEntity;
import com.circleup.group.group.GroupMemberEntity;
import com.circleup.group.group.GroupMemberRepository;
import com.circleup.group.group.GroupRepository;
import com.circleup.group.group.GroupRequestExceptionHandler;
import com.circleup.group.group.GroupRole;
import com.circleup.group.group.GroupService;
import com.circleup.group.group.UserAccountLookup;
import com.circleup.group.grpc.GroupGrpcService;
import com.circleup.group.grpc.GroupMemberCache;
import com.circleup.group.invites.InviteController;
import com.circleup.group.invites.InviteEntity;
import com.circleup.group.invites.InviteRepository;
import com.circleup.group.invites.InviteResponse;
import com.circleup.group.invites.InviteService;
import com.circleup.group.invites.InviteStatus;
import com.circleup.group.rules.AdminRulesController;
import com.circleup.group.rules.AuditLogRepository;
import com.circleup.group.rules.RuleEntity;
import com.circleup.group.rules.RuleRepository;
import com.circleup.group.rules.RulesService;
import com.circleup.proto.group.GetGroupRequest;
import com.circleup.proto.group.GetGroupResponse;
import com.circleup.proto.group.GetMemberIdsRequest;
import com.circleup.proto.group.GetMemberIdsResponse;
import com.circleup.proto.group.GetRulesRequest;
import com.circleup.proto.group.GroupServiceGrpc;
import com.circleup.proto.group.IsMemberRequest;
import com.circleup.proto.group.IsMemberResponse;
import com.circleup.proto.group.NotifyGroupRequest;
import com.circleup.proto.group.NotifyUsersRequest;
import io.grpc.ManagedChannel;
import io.grpc.Server;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.inprocess.InProcessChannelBuilder;
import io.grpc.inprocess.InProcessServerBuilder;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.data.redis.core.SetOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.method.annotation.AuthenticationPrincipalArgumentResolver;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/**
 * A-24 [part 3 of 7] additional {@code TC-GRP-01} to {@code TC-GRP-10} coverage focusing on
 * gRPC edge cases, Redis resilience, bean/path validation, {@code ApiError} contracts, and
 * mocked multi-service rule boundary and membership flows without requiring a live Docker daemon.
 */
class GroupTcGrpPart3ContractAndEdgeTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-22T15:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);

    private GroupRepository groupRepository;
    private GroupMemberRepository groupMemberRepository;
    private InviteRepository inviteRepository;
    private RuleRepository ruleRepository;
    private AuditLogRepository auditLogRepository;
    private StringRedisTemplate redisTemplate;
    private SetOperations<String, String> setOperations;
    private GroupMemberCache groupMemberCache;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        groupRepository = mock(GroupRepository.class);
        groupMemberRepository = mock(GroupMemberRepository.class);
        inviteRepository = mock(InviteRepository.class);
        ruleRepository = mock(RuleRepository.class);
        auditLogRepository = mock(AuditLogRepository.class);
        redisTemplate = mock(StringRedisTemplate.class);
        setOperations = mock(SetOperations.class);
        when(redisTemplate.opsForSet()).thenReturn(setOperations);
        groupMemberCache = new GroupMemberCache(redisTemplate, groupMemberRepository, Duration.ofMinutes(15));
    }

    @AfterEach
    void tearDown() {
        SecurityContextHolder.clearContext();
    }

    @Test
    @DisplayName("TC-GRP-10 Edge: gRPC contract validation, null/empty fields, sanitized INTERNAL errors, and UNIMPLEMENTED RPCs")
    void tcGrp10GrpcContractEdgeCasesAndSanitizedErrors() throws Exception {
        UUID groupId = UUID.randomUUID();
        UUID userId = UUID.randomUUID();
        GroupEntity sparseGroup = new GroupEntity("Minimal Group", userId, null, null);
        sparseGroup.setId(groupId);

        when(redisTemplate.hasKey(GroupMemberCache.cacheKey(groupId))).thenReturn(true);
        when(setOperations.isMember(GroupMemberCache.cacheKey(groupId), userId.toString())).thenReturn(true);
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, userId)).thenReturn(Optional.empty());
        when(groupRepository.existsById(groupId)).thenReturn(true);
        when(groupRepository.findById(groupId)).thenReturn(Optional.of(sparseGroup));
        when(groupMemberRepository.countByGroupId(groupId)).thenReturn(0L);

        GroupGrpcService grpcService = new GroupGrpcService(groupRepository, groupMemberRepository, groupMemberCache);
        String serverName = InProcessServerBuilder.generateName();
        Server server = InProcessServerBuilder.forName(serverName)
                .directExecutor()
                .addService(grpcService)
                .build()
                .start();
        ManagedChannel channel = InProcessChannelBuilder.forName(serverName)
                .directExecutor()
                .build();
        try {
            GroupServiceGrpc.GroupServiceBlockingStub stub = GroupServiceGrpc.newBlockingStub(channel);

            // Cache reports member while DB role lookup is empty -> still returns isMember=true with empty role
            IsMemberResponse memberNoRole = stub.isMember(IsMemberRequest.newBuilder()
                    .setGroupId(groupId.toString())
                    .setUserId(userId.toString())
                    .build());
            assertThat(memberNoRole.getIsMember()).isTrue();
            assertThat(memberNoRole.getRole()).isEmpty();

            // Blank/invalid UUIDs return INVALID_ARGUMENT
            assertThatThrownBy(() -> stub.isMember(IsMemberRequest.newBuilder()
                    .setGroupId("")
                    .setUserId(userId.toString())
                    .build()))
                    .isInstanceOf(StatusRuntimeException.class)
                    .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                    .isEqualTo(Status.Code.INVALID_ARGUMENT);

            assertThatThrownBy(() -> stub.getMemberIds(GetMemberIdsRequest.newBuilder()
                    .setGroupId("bad-uuid")
                    .build()))
                    .isInstanceOf(StatusRuntimeException.class)
                    .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                    .isEqualTo(Status.Code.INVALID_ARGUMENT);

            // Empty group that exists returns empty list instead of NOT_FOUND
            when(setOperations.members(GroupMemberCache.cacheKey(groupId))).thenReturn(Set.of());
            when(groupMemberRepository.findByGroupId(groupId)).thenReturn(List.of());
            GetMemberIdsResponse emptyIds = stub.getMemberIds(GetMemberIdsRequest.newBuilder()
                    .setGroupId(groupId.toString())
                    .build());
            assertThat(emptyIds.getUserIdsList()).isEmpty();

            // Sparse group without description or createdAt maps clean proto defaults
            GetGroupResponse sparseResp = stub.getGroup(GetGroupRequest.newBuilder()
                    .setGroupId(groupId.toString())
                    .build());
            assertThat(sparseResp.getDescription()).isEmpty();
            assertThat(sparseResp.hasCreatedAt()).isFalse();
            assertThat(sparseResp.getMemberCount()).isZero();

            // Unexpected DB exception maps to INTERNAL without leaking raw cause text
            when(groupRepository.findById(groupId)).thenThrow(new IllegalStateException("secret db host password"));
            assertThatThrownBy(() -> stub.getGroup(GetGroupRequest.newBuilder()
                    .setGroupId(groupId.toString())
                    .build()))
                    .isInstanceOf(StatusRuntimeException.class)
                    .satisfies(ex -> {
                        StatusRuntimeException sre = (StatusRuntimeException) ex;
                        assertThat(sre.getStatus().getCode()).isEqualTo(Status.Code.INTERNAL);
                        assertThat(sre.getStatus().getDescription()).isEqualTo("Internal group service error");
                    });

            // Unimplemented proto RPCs return UNIMPLEMENTED
            assertThatThrownBy(() -> stub.notifyUsers(NotifyUsersRequest.getDefaultInstance()))
                    .isInstanceOf(StatusRuntimeException.class)
                    .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                    .isEqualTo(Status.Code.UNIMPLEMENTED);
            assertThatThrownBy(() -> stub.notifyGroup(NotifyGroupRequest.getDefaultInstance()))
                    .isInstanceOf(StatusRuntimeException.class)
                    .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                    .isEqualTo(Status.Code.UNIMPLEMENTED);
            assertThatThrownBy(() -> stub.getRules(GetRulesRequest.getDefaultInstance()))
                    .isInstanceOf(StatusRuntimeException.class)
                    .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                    .isEqualTo(Status.Code.UNIMPLEMENTED);
        } finally {
            channel.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
            server.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
        }
    }

    @Test
    @DisplayName("TC-GRP-10 Cache: GroupMemberCache skips SADD on empty DB and swallows Redis write failures")
    void tcGrp10CacheResilienceOnEmptyDbAndRedisTimeouts() {
        UUID groupId = UUID.randomUUID();
        UUID userId = UUID.randomUUID();
        String key = GroupMemberCache.cacheKey(groupId);

        when(setOperations.isMember(key, userId.toString())).thenReturn(false);
        when(redisTemplate.hasKey(key)).thenReturn(false);
        when(groupMemberRepository.findByGroupId(groupId)).thenReturn(List.of());

        assertThat(groupMemberCache.isMember(groupId, userId)).isFalse();
        verify(setOperations, never()).add(anyString(), any(String[].class));

        when(redisTemplate.hasKey(key)).thenThrow(new QueryTimeoutException("timeout"));
        groupMemberCache.addMember(groupId, userId);
        groupMemberCache.removeMember(groupId, userId);
        doThrow(new QueryTimeoutException("timeout")).when(redisTemplate).delete(key);
        groupMemberCache.invalidate(groupId);
    }

    @Test
    @DisplayName("TC-GRP-01/02/03/04/07 API Validation: Malformed JSON, UUID mismatch, fieldErrors, header accept, and 500 sanitization")
    void tcGrpApiValidationAndErrorContractResponses() throws Exception {
        GroupService groupService = mock(GroupService.class);
        InviteService inviteService = mock(InviteService.class);
        RulesService rulesService = mock(RulesService.class);

        MockMvc mvc = MockMvcBuilders.standaloneSetup(
                        new GroupController(groupService),
                        new InviteController(inviteService),
                        new AdminRulesController(rulesService)
                )
                .setControllerAdvice(
                        new GroupRequestExceptionHandler(FIXED_CLOCK),
                        new GlobalExceptionHandler(FIXED_CLOCK)
                )
                .setCustomArgumentResolvers(new AuthenticationPrincipalArgumentResolver())
                .build();

        UUID userId = UUID.randomUUID();
        UUID groupId = UUID.randomUUID();
        authenticate(userId, "ADMIN", "US", "org-1");

        // Malformed JSON across group, invite, and transfer endpoints -> 400 ApiError
        mvc.perform(post("/api/groups")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{bad-json"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.message").value("Malformed JSON request body"));

        mvc.perform(post("/api/groups/{groupId}/invites", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{bad-json"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));

        mvc.perform(post("/api/groups/{groupId}/transfer", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{bad-json"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));

        // Invalid UUID path parameters -> 400 ApiError
        mvc.perform(get("/api/groups/not-a-uuid"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));
        mvc.perform(delete("/api/groups/{groupId}/invites/not-a-uuid", groupId))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));
        mvc.perform(post("/api/groups/not-a-uuid/leave"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));

        // Bean validation fieldErrors on oversized name, invalid invite TTL, missing transfer target, missing rules
        mvc.perform(post("/api/groups")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"" + "a".repeat(121) + "\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors[*].field", hasItem("name")));

        mvc.perform(post("/api/groups/{groupId}/invites", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"channel\":\"EMAIL\",\"contact\":\"" + "c".repeat(256) + "\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors[*].field", hasItem("contact")));

        mvc.perform(post("/api/groups/{groupId}/transfer", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors[*].field", hasItem("newOwnerId")));

        mvc.perform(put("/api/admin/rules")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"scope\":\"ORG\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors[*].field", hasItem("rules")));

        // Blank scope on AdminRulesController -> 400 ApiError via GlobalExceptionHandler
        mvc.perform(get("/api/admin/rules").param("scope", " "))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));

        // Invalid pagination bounds -> 400 ApiError
        mvc.perform(get("/api/groups").param("page", "-1"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));
        mvc.perform(get("/api/groups").param("size", "101"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));

        // Accept invite ignores omitted body/header and resolves account age via AuthService -> 200 or 503 when down
        when(inviteService.acceptInvite(
                eq("hdr-code-1"),
                eq(userId),
                eq("org-1"),
                eq("US")
        )).thenReturn(new InviteResponse(
                UUID.randomUUID(),
                groupId,
                "Ops",
                UUID.randomUUID(),
                userId,
                null,
                com.circleup.group.invites.InviteChannel.LINK,
                "hdr-code-1",
                InviteStatus.ACCEPTED,
                FIXED_NOW.plus(1, ChronoUnit.DAYS),
                FIXED_NOW
        ));

        mvc.perform(post("/api/invites/{tokenOrId}/accept", "hdr-code-1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ACCEPTED"));

        when(inviteService.acceptInvite(
                eq("hdr-code-down"),
                eq(userId),
                eq("org-1"),
                eq("US")
        )).thenThrow(Status.UNAVAILABLE.withDescription("Auth service is unavailable").asRuntimeException());

        mvc.perform(post("/api/invites/{tokenOrId}/accept", "hdr-code-down"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.status").value(503));

        // Unhandled runtime exception returns sanitized 500 ApiError without internal leak
        when(groupService.getGroup(groupId)).thenThrow(new RuntimeException("internal jdbc detail"));
        mvc.perform(get("/api/groups/{groupId}", groupId))
                .andExpect(status().isInternalServerError())
                .andExpect(jsonPath("$.status").value(500))
                .andExpect(jsonPath("$.message").value("An unexpected error occurred"));
    }

    @Test
    @DisplayName("TC-GRP-01/07/08/10 Integration Mocks: Exact rule boundaries and full invite->member->transfer->leave->gRPC lifecycle")
    void tcGrpRuleBoundariesAndEndToEndMemberLifecycleWithGrpc() throws Exception {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID joinerId = UUID.randomUUID();
        UUID inviteId = UUID.randomUUID();

        GroupEntity group = new GroupEntity("Trail Crew", ownerId, "Alpine", Map.of("orgId", "org-7", "region", "EU"));
        group.setId(groupId);
        group.setCreatedAt(FIXED_NOW.minusSeconds(3600));
        group.setUpdatedAt(FIXED_NOW.minusSeconds(3600));

        RuleEntity globalRule = new RuleEntity(
                RuleScope.GLOBAL, null, new RuleSet(2, 10, 13, 120, 10, 8), 1, ownerId
        );
        RuleEntity orgRule = new RuleEntity(
                RuleScope.ORG, "org-7", RuleSet.builder().maxGroupSize(3).build(), 1, ownerId
        );
        when(ruleRepository.findRule(RuleScope.GLOBAL, null)).thenReturn(Optional.of(globalRule));
        when(ruleRepository.findRule(RuleScope.ORG, "org-7")).thenReturn(Optional.of(orgRule));

        InMemoryRulesCache rulesCache = new InMemoryRulesCache();
        RuleResolver ruleResolver = new RuleResolver(
                (scope, scopeId) -> ruleRepository.findRule(scope, scopeId).map(RuleEntity::getRules),
                rulesCache
        );
        RulesService realRulesService = new RulesService(
                ruleRepository,
                auditLogRepository,
                ruleResolver,
                (scope, scopeId) -> { },
                FIXED_CLOCK,
                Duration.ofHours(24),
                5
        );
        GroupService realGroupService = new GroupService(
                groupRepository, groupMemberRepository, groupMemberCache, FIXED_CLOCK
        );
        UserAccountLookup accountLookup = mock(UserAccountLookup.class);
        InviteService realInviteService = new InviteService(
                inviteRepository,
                groupRepository,
                groupMemberRepository,
                realRulesService,
                groupMemberCache,
                accountLookup
        );
        GroupGrpcService realGrpcService = new GroupGrpcService(
                groupRepository, groupMemberRepository, groupMemberCache
        );

        InviteEntity pending = new InviteEntity(
                groupId, ownerId, joinerId, "joiner@example.com", "life-code-1",
                InviteStatus.PENDING, Instant.now().plus(1, ChronoUnit.DAYS)
        );
        pending.setId(inviteId);

        Map<UUID, GroupMemberEntity> persistedMembers = new HashMap<>();
        GroupMemberEntity ownerRow = new GroupMemberEntity(groupId, ownerId, GroupRole.OWNER);
        persistedMembers.put(ownerId, ownerRow);
        persistedMembers.put(UUID.randomUUID(), new GroupMemberEntity(groupId, UUID.randomUUID(), GroupRole.MEMBER));

        when(inviteRepository.findByToken("life-code-1")).thenReturn(Optional.of(pending));
        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(groupRepository.save(any(GroupEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        when(inviteRepository.save(any(InviteEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        when(groupMemberRepository.existsByGroupIdAndUserId(eq(groupId), any()))
                .thenAnswer(inv -> persistedMembers.containsKey(inv.getArgument(1)));
        when(groupMemberRepository.findByGroupIdAndUserId(eq(groupId), any()))
                .thenAnswer(inv -> Optional.ofNullable(persistedMembers.get(inv.getArgument(1))));
        when(groupMemberRepository.countByGroupId(groupId)).thenAnswer(inv -> (long) persistedMembers.size());
        when(groupMemberRepository.countByUserId(joinerId)).thenReturn(4L); // exact boundary < 5
        when(groupMemberRepository.save(any(GroupMemberEntity.class))).thenAnswer(inv -> {
            GroupMemberEntity saved = inv.getArgument(0);
            persistedMembers.put(saved.getUserId(), saved);
            return saved;
        });
        org.mockito.Mockito.doAnswer(inv -> {
            GroupMemberEntity removed = inv.getArgument(0);
            persistedMembers.remove(removed.getUserId());
            return null;
        }).when(groupMemberRepository).delete(any(GroupMemberEntity.class));

        when(redisTemplate.hasKey(GroupMemberCache.cacheKey(groupId))).thenReturn(true);
        when(setOperations.isMember(GroupMemberCache.cacheKey(groupId), joinerId.toString()))
                .thenAnswer(inv -> persistedMembers.containsKey(joinerId));
        when(setOperations.isMember(GroupMemberCache.cacheKey(groupId), ownerId.toString()))
                .thenAnswer(inv -> persistedMembers.containsKey(ownerId));

        // Just shy of 24h minAccountAge must fail; >= 24h succeeds when count == maxGroupSize - 1 (2 < 3)
        Instant tooNewAccount = Instant.now().minus(Duration.ofHours(24).minusSeconds(10));
        when(accountLookup.getAccountCreatedAt(joinerId)).thenReturn(tooNewAccount);
        assertThatThrownBy(() -> realInviteService.acceptInvite("life-code-1", joinerId, null, null))
                .isInstanceOf(StatusRuntimeException.class)
                .hasMessageContaining("minimum join age");

        Instant eligibleAccount = Instant.now().minus(Duration.ofHours(24).plusSeconds(10));
        when(accountLookup.getAccountCreatedAt(joinerId)).thenReturn(eligibleAccount);
        InviteResponse accepted = realInviteService.acceptInvite("life-code-1", joinerId, null, null);
        assertThat(accepted.status()).isEqualTo(InviteStatus.ACCEPTED);
        verify(setOperations).add(GroupMemberCache.cacheKey(groupId), joinerId.toString());

        String serverName = InProcessServerBuilder.generateName();
        Server server = InProcessServerBuilder.forName(serverName).directExecutor().addService(realGrpcService).build().start();
        ManagedChannel channel = InProcessChannelBuilder.forName(serverName).directExecutor().build();
        try {
            GroupServiceGrpc.GroupServiceBlockingStub stub = GroupServiceGrpc.newBlockingStub(channel);

            assertThat(stub.isMember(IsMemberRequest.newBuilder()
                    .setGroupId(groupId.toString()).setUserId(joinerId.toString()).build()).getRole())
                    .isEqualTo("MEMBER");

            // Transfer ownership to joiner, verify gRPC reflects new ownerId & MEMBER role on old owner
            realGroupService.transferOwnership(groupId, joinerId, ownerId);
            GetGroupResponse afterTransfer = stub.getGroup(GetGroupRequest.newBuilder()
                    .setGroupId(groupId.toString()).build());
            assertThat(afterTransfer.getOwnerId()).isEqualTo(joinerId.toString());
            assertThat(stub.isMember(IsMemberRequest.newBuilder()
                    .setGroupId(groupId.toString()).setUserId(ownerId.toString()).build()).getRole())
                    .isEqualTo("MEMBER");

            // Old owner leaves, gRPC reflects departure and SREM invoked
            realGroupService.leaveGroup(groupId, ownerId);
            verify(setOperations).remove(GroupMemberCache.cacheKey(groupId), ownerId.toString());
            assertThat(stub.isMember(IsMemberRequest.newBuilder()
                    .setGroupId(groupId.toString()).setUserId(ownerId.toString()).build()).getIsMember())
                    .isFalse();
        } finally {
            channel.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
            server.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
        }
    }

    private void authenticate(UUID userId, String role, String region, String orgId) {
        CurrentUser principal = new CurrentUser(userId, role, region, orgId);
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken(
                        principal,
                        null,
                        List.of(new SimpleGrantedAuthority("ROLE_" + role))
                )
        );
    }

    private static final class InMemoryRulesCache implements RulesCache {

        private final Map<RuleContext, RuleSet> store = new HashMap<>();

        @Override
        public Optional<RuleSet> get(RuleContext context) {
            return Optional.ofNullable(store.get(context));
        }

        @Override
        public void put(RuleContext context, RuleSet rules) {
            store.put(context, rules);
        }

        @Override
        public void put(RuleContext context, RuleSet rules, Duration ttl) {
            store.put(context, rules);
        }

        @Override
        public void invalidate(RuleContext context) {
            store.remove(context);
        }
    }
}
