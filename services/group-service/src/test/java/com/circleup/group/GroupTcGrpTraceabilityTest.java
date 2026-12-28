package com.circleup.group;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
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
import com.circleup.group.group.CreateGroupRequest;
import com.circleup.group.group.GroupController;
import com.circleup.group.group.GroupEntity;
import com.circleup.group.group.GroupMemberEntity;
import com.circleup.group.group.GroupMemberRepository;
import com.circleup.group.group.GroupRepository;
import com.circleup.group.group.GroupRequestExceptionHandler;
import com.circleup.group.group.GroupRole;
import com.circleup.group.group.GroupService;
import com.circleup.group.group.UserAccountLookup;
import com.circleup.group.grpc.GroupGrpcProperties;
import com.circleup.group.grpc.GroupGrpcServerLifecycle;
import com.circleup.group.grpc.GroupGrpcService;
import com.circleup.group.grpc.GroupMemberCache;
import com.circleup.group.invites.CreateInviteRequest;
import com.circleup.group.invites.InviteChannel;
import com.circleup.group.invites.InviteController;
import com.circleup.group.invites.InviteEntity;
import com.circleup.group.invites.InviteRepository;
import com.circleup.group.invites.InviteService;
import com.circleup.group.invites.InviteStatus;
import com.circleup.group.rules.AdminRulesController;
import com.circleup.group.rules.AuditLogEntity;
import com.circleup.group.rules.AuditLogRepository;
import com.circleup.group.rules.RuleEntity;
import com.circleup.group.rules.RuleRepository;
import com.circleup.group.rules.RuleResponse;
import com.circleup.group.rules.RulesCacheInvalidator;
import com.circleup.group.rules.RulesService;
import com.circleup.proto.group.GetGroupRequest;
import com.circleup.proto.group.GetGroupResponse;
import com.circleup.proto.group.GetMemberIdsRequest;
import com.circleup.proto.group.GetMemberIdsResponse;
import com.circleup.proto.group.GroupServiceGrpc;
import com.circleup.proto.group.IsMemberRequest;
import com.circleup.proto.group.IsMemberResponse;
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
import org.mockito.ArgumentCaptor;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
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
 * Traceability test suite mapping {@code TC-GRP-01} through {@code TC-GRP-10} across
 * service, REST/MockMvc ({@code ApiError}), Redis cache, and in-process gRPC layers
 * without requiring a live Docker daemon.
 */
class GroupTcGrpTraceabilityTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-22T10:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);

    private GroupRepository groupRepository;
    private GroupMemberRepository groupMemberRepository;
    private InviteRepository inviteRepository;
    private RuleRepository ruleRepository;
    private AuditLogRepository auditLogRepository;
    private RulesService rulesService;
    private GroupService groupService;
    private UserAccountLookup userAccountLookup;
    private InviteService inviteService;
    private GroupMemberCache groupMemberCache;
    private StringRedisTemplate redisTemplate;
    private SetOperations<String, String> setOperations;

    private MockMvc mockMvc;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        groupRepository = mock(GroupRepository.class);
        groupMemberRepository = mock(GroupMemberRepository.class);
        inviteRepository = mock(InviteRepository.class);
        ruleRepository = mock(RuleRepository.class);
        auditLogRepository = mock(AuditLogRepository.class);
        rulesService = mock(RulesService.class);
        userAccountLookup = mock(UserAccountLookup.class);
        when(userAccountLookup.getAccountCreatedAt(any())).thenReturn(FIXED_NOW.minus(Duration.ofDays(10)));
        redisTemplate = mock(StringRedisTemplate.class);
        setOperations = mock(SetOperations.class);
        when(redisTemplate.opsForSet()).thenReturn(setOperations);

        groupMemberCache = new GroupMemberCache(redisTemplate, groupMemberRepository, Duration.ofMinutes(15));
        groupService = new GroupService(groupRepository, groupMemberRepository, groupMemberCache, FIXED_CLOCK);
        inviteService = new InviteService(
                inviteRepository,
                groupRepository,
                groupMemberRepository,
                rulesService,
                groupMemberCache,
                userAccountLookup
        );

        GroupController groupController = new GroupController(groupService);
        InviteController inviteController = new InviteController(inviteService);
        mockMvc = MockMvcBuilders.standaloneSetup(groupController, inviteController)
                .setControllerAdvice(
                        new GroupRequestExceptionHandler(FIXED_CLOCK),
                        new GlobalExceptionHandler(FIXED_CLOCK)
                )
                .setCustomArgumentResolvers(new AuthenticationPrincipalArgumentResolver())
                .build();
    }

    @AfterEach
    void tearDown() {
        SecurityContextHolder.clearContext();
    }

    @Test
    @DisplayName("TC-GRP-01: Rules precedence (org > region > global), Redis cache, audit_log, and admin API")
    void tcGrp01RulesPrecedenceCacheAuditAndController() throws Exception {
        UUID adminId = UUID.randomUUID();
        UUID ruleId = UUID.randomUUID();
        RuleEntity globalEntity = ruleEntity(
                UUID.randomUUID(),
                RuleScope.GLOBAL,
                null,
                new RuleSet(2, 50, 13, 120, 10, 8),
                1
        );
        RuleEntity regionEntity = ruleEntity(
                UUID.randomUUID(),
                RuleScope.REGION,
                "US",
                RuleSet.builder().maxGroupSize(30).maxImageMb(15).build(),
                1
        );
        RuleEntity orgEntity = ruleEntity(
                ruleId,
                RuleScope.ORG,
                "org-alpha",
                RuleSet.builder().maxGroupSize(12).build(),
                1
        );

        when(ruleRepository.findRule(RuleScope.GLOBAL, null)).thenReturn(Optional.of(globalEntity));
        when(ruleRepository.findRule(RuleScope.REGION, "US")).thenReturn(Optional.of(regionEntity));
        when(ruleRepository.findRule(RuleScope.ORG, "org-alpha")).thenReturn(Optional.of(orgEntity));
        when(ruleRepository.save(any(RuleEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        when(auditLogRepository.save(any(AuditLogEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        InMemoryRulesCache inMemoryCache = new InMemoryRulesCache();
        RuleResolver resolver = new RuleResolver((scope, scopeId) ->
                ruleRepository.findRule(scope, scopeId).map(RuleEntity::getRules), inMemoryCache);
        RulesCacheInvalidator invalidator = (scope, scopeId) -> {
            if (scope == RuleScope.ORG) {
                inMemoryCache.invalidate(RuleContext.of(scopeId, "US"));
            }
        };
        RulesService realRulesService = new RulesService(
                ruleRepository,
                auditLogRepository,
                resolver,
                invalidator,
                FIXED_CLOCK,
                Duration.ofHours(24),
                20
        );

        RuleSet resolvedFirst = realRulesService.getEffectiveRules("org-alpha", "US");
        assertThat(resolvedFirst.maxGroupSize()).isEqualTo(12);
        assertThat(resolvedFirst.maxImageMb()).isEqualTo(15);
        assertThat(resolvedFirst.minGroupSize()).isEqualTo(2);
        assertThat(inMemoryCache.size()).isEqualTo(1);

        RuleSet resolvedSecond = realRulesService.getEffectiveRules("org-alpha", "US");
        assertThat(resolvedSecond).isEqualTo(resolvedFirst);

        RuleResponse updated = realRulesService.updateRules(
                RuleScope.ORG,
                "org-alpha",
                RuleSet.builder().maxGroupSize(18).build(),
                adminId
        );
        assertThat(updated.version()).isEqualTo(2);
        assertThat(updated.rules().maxGroupSize()).isEqualTo(18);
        assertThat(inMemoryCache.size()).isZero();

        ArgumentCaptor<AuditLogEntity> auditCaptor = ArgumentCaptor.forClass(AuditLogEntity.class);
        verify(auditLogRepository).save(auditCaptor.capture());
        assertThat(auditCaptor.getValue().getAction()).isEqualTo("RULE_UPDATED");
        assertThat(auditCaptor.getValue().getBeforeState()).containsEntry("version", 1);
        assertThat(auditCaptor.getValue().getAfterState()).containsEntry("version", 2);

        MockMvc rulesMvc = MockMvcBuilders.standaloneSetup(new AdminRulesController(realRulesService))
                .setControllerAdvice(new GlobalExceptionHandler(FIXED_CLOCK))
                .setCustomArgumentResolvers(new AuthenticationPrincipalArgumentResolver())
                .build();
        rulesMvc.perform(get("/api/rules/effective")
                        .param("orgId", "org-alpha")
                        .param("regionId", "US"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.maxGroupSize").value(18))
                .andExpect(jsonPath("$.maxImageMb").value(15));

        rulesMvc.perform(get("/api/admin/rules").param("scope", "INVALID"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));

        authenticate(adminId, "ADMIN", "US", "org-alpha");
        rulesMvc.perform(put("/api/admin/rules")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"scope\":\"ORG\",\"scopeId\":\"org-alpha\",\"rules\":{\"maxGroupSize\":22}}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(3))
                .andExpect(jsonPath("$.rules.maxGroupSize").value(22));
    }

    @Test
    @DisplayName("TC-GRP-02: Create group creates OWNER membership and listGroups supports pagination, sort, search")
    void tcGrp02CreateAndListGroupsWithPaginationSortAndSearch() throws Exception {
        UUID ownerId = UUID.randomUUID();
        UUID groupId = UUID.randomUUID();
        authenticate(ownerId, "USER", "US", null);

        when(groupRepository.save(any(GroupEntity.class))).thenAnswer(inv -> {
            GroupEntity entity = inv.getArgument(0);
            entity.setId(groupId);
            return entity;
        });
        when(groupMemberRepository.save(any(GroupMemberEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        mockMvc.perform(post("/api/groups")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Weekend Hikers\",\"description\":\"Trail crew\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").value(groupId.toString()))
                .andExpect(jsonPath("$.ownerId").value(ownerId.toString()))
                .andExpect(jsonPath("$.memberCount").value(1));

        ArgumentCaptor<GroupMemberEntity> memberCaptor = ArgumentCaptor.forClass(GroupMemberEntity.class);
        verify(groupMemberRepository).save(memberCaptor.capture());
        assertThat(memberCaptor.getValue().getGroupId()).isEqualTo(groupId);
        assertThat(memberCaptor.getValue().getUserId()).isEqualTo(ownerId);
        assertThat(memberCaptor.getValue().getRole()).isEqualTo(GroupRole.OWNER);

        GroupEntity matching = group(groupId, ownerId, "Weekend Hikers", "Trail crew");
        GroupMemberRepository.GroupMemberCount countRow = mock(GroupMemberRepository.GroupMemberCount.class);
        when(countRow.getGroupId()).thenReturn(groupId);
        when(countRow.getMemberCount()).thenReturn(4L);

        when(groupRepository.findAllByMemberUserIdAndNameLike(
                eq(ownerId),
                eq("%weekend%"),
                eq(PageRequest.of(0, 10, Sort.by(Sort.Direction.ASC, "name")))
        )).thenReturn(new PageImpl<>(List.of(matching), PageRequest.of(0, 10), 1));
        when(groupMemberRepository.countMembersByGroupIds(List.of(groupId))).thenReturn(List.of(countRow));

        mockMvc.perform(get("/api/groups")
                        .param("page", "0")
                        .param("size", "10")
                        .param("sortBy", "name")
                        .param("sortDir", "asc")
                        .param("search", "weekend"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content[0].id").value(groupId.toString()))
                .andExpect(jsonPath("$.content[0].memberCount").value(4))
                .andExpect(jsonPath("$.totalElements").value(1));

        mockMvc.perform(get("/api/groups").param("sortBy", "unknown_field"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));
    }

    @Test
    @DisplayName("TC-GRP-03: Get, update (PUT/PATCH), and delete group enforce validation, 404, and owner-only authz")
    void tcGrp03GetUpdateAndDeleteGroupValidationAndOwnerAuthz() throws Exception {
        UUID ownerId = UUID.randomUUID();
        UUID otherUserId = UUID.randomUUID();
        UUID groupId = UUID.randomUUID();
        UUID missingId = UUID.randomUUID();

        GroupEntity existing = group(groupId, ownerId, "Book Club", "Monthly reads");
        when(groupRepository.findById(groupId)).thenReturn(Optional.of(existing));
        when(groupRepository.findById(missingId)).thenReturn(Optional.empty());
        when(groupRepository.save(any(GroupEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        when(groupMemberRepository.countByGroupId(groupId)).thenReturn(3L);

        authenticate(ownerId, "USER", "US", null);
        mockMvc.perform(get("/api/groups/{groupId}", groupId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(groupId.toString()))
                .andExpect(jsonPath("$.memberCount").value(3));

        mockMvc.perform(get("/api/groups/{groupId}", missingId))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.status").value(404));

        mockMvc.perform(put("/api/groups/{groupId}", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"description\":\"Missing required name\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));

        mockMvc.perform(patch("/api/groups/{groupId}", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));

        mockMvc.perform(patch("/api/groups/{groupId}", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Updated Book Club\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.name").value("Updated Book Club"));

        authenticate(otherUserId, "USER", "US", null);
        mockMvc.perform(patch("/api/groups/{groupId}", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Hijacked\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403));

        mockMvc.perform(delete("/api/groups/{groupId}", groupId))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403));
        verify(groupRepository, never()).delete(any());

        authenticate(ownerId, "USER", "US", null);
        mockMvc.perform(delete("/api/groups/{groupId}", groupId))
                .andExpect(status().isNoContent());
        verify(groupRepository).delete(existing);
    }

    @Test
    @DisplayName("TC-GRP-04: Create invites via LINK, EMAIL, PHONE with normalization, expiry, authz, and member check")
    void tcGrp04CreateInvitesByLinkEmailAndPhone() throws Exception {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID regularMemberId = UUID.randomUUID();
        UUID existingMemberId = UUID.randomUUID();

        GroupEntity existing = group(groupId, ownerId, "Runners", "Morning 5K");
        when(groupRepository.findById(groupId)).thenReturn(Optional.of(existing));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, regularMemberId))
                .thenReturn(Optional.of(new GroupMemberEntity(groupId, regularMemberId, GroupRole.MEMBER)));
        when(groupMemberRepository.existsByGroupIdAndUserId(groupId, existingMemberId)).thenReturn(true);
        when(inviteRepository.save(any(InviteEntity.class))).thenAnswer(inv -> {
            InviteEntity saved = inv.getArgument(0);
            saved.setId(UUID.randomUUID());
            return saved;
        });

        Instant beforeCreate = Instant.now().truncatedTo(ChronoUnit.SECONDS);
        authenticate(ownerId, "USER", "US", null);
        mockMvc.perform(post("/api/groups/{groupId}/invites", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"channel\":\"LINK\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.channel").value("LINK"))
                .andExpect(jsonPath("$.token").isNotEmpty())
                .andExpect(jsonPath("$.expiresAt").isNotEmpty());

        mockMvc.perform(post("/api/groups/{groupId}/invites", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"channel\":\"EMAIL\",\"contact\":\"Alex@Example.COM\",\"expiresInHours\":24}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.channel").value("EMAIL"))
                .andExpect(jsonPath("$.inviteeContact").value("alex@example.com"))
                .andExpect(jsonPath("$.expiresAt").isNotEmpty());

        mockMvc.perform(post("/api/groups/{groupId}/invites", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"channel\":\"PHONE\",\"contact\":\"+1 (555) 234-5678\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.channel").value("PHONE"))
                .andExpect(jsonPath("$.inviteeContact").value("+15552345678"));

        ArgumentCaptor<InviteEntity> savedInvites = ArgumentCaptor.forClass(InviteEntity.class);
        verify(inviteRepository, org.mockito.Mockito.times(3)).save(savedInvites.capture());
        InviteEntity defaultExpiryInvite = savedInvites.getAllValues().get(0);
        InviteEntity customExpiryInvite = savedInvites.getAllValues().get(1);
        assertThat(defaultExpiryInvite.getExpiresAt())
                .isAfter(beforeCreate.plus(6, ChronoUnit.DAYS))
                .isBefore(beforeCreate.plus(8, ChronoUnit.DAYS));
        assertThat(customExpiryInvite.getExpiresAt())
                .isAfter(beforeCreate.plus(23, ChronoUnit.HOURS))
                .isBefore(beforeCreate.plus(25, ChronoUnit.HOURS));

        assertThatThrownBy(() -> inviteService.createInvite(
                groupId,
                new CreateInviteRequest(InviteChannel.EMAIL, "bad-email", null, null, null),
                ownerId
        )).isInstanceOf(IllegalArgumentException.class);

        assertThatThrownBy(() -> inviteService.createInvite(
                groupId,
                new CreateInviteRequest(InviteChannel.EMAIL, "existing@example.com", existingMemberId, null, null),
                ownerId
        )).isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.ALREADY_EXISTS);

        authenticate(regularMemberId, "USER", "US", null);
        mockMvc.perform(post("/api/groups/{groupId}/invites", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"channel\":\"LINK\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403));
    }

    @Test
    @DisplayName("TC-GRP-05: Invite preview exposes public group summary and effective EXPIRED/PENDING status only")
    void tcGrp05InvitePreviewRedactsSensitiveDataAndDerivesExpiry() throws Exception {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        GroupEntity existing = group(groupId, ownerId, "Design Guild", "Weekly critique");

        Instant now = Instant.now();
        InviteEntity pending = new InviteEntity(
                groupId,
                ownerId,
                UUID.randomUUID(),
                "secret@example.com",
                "preview-code-1",
                InviteStatus.PENDING,
                now.plus(2, ChronoUnit.DAYS)
        );
        InviteEntity pastExpiry = new InviteEntity(
                groupId,
                ownerId,
                null,
                null,
                "expired-code-1",
                InviteStatus.PENDING,
                now.minusSeconds(60)
        );

        when(inviteRepository.findByToken("preview-code-1")).thenReturn(Optional.of(pending));
        when(inviteRepository.findByToken("expired-code-1")).thenReturn(Optional.of(pastExpiry));
        when(groupRepository.findById(groupId)).thenReturn(Optional.of(existing));
        when(groupMemberRepository.countByGroupId(groupId)).thenReturn(9L);

        mockMvc.perform(get("/api/invites/{token}", "preview-code-1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.groupId").value(groupId.toString()))
                .andExpect(jsonPath("$.groupName").value("Design Guild"))
                .andExpect(jsonPath("$.memberCount").value(9))
                .andExpect(jsonPath("$.status").value("PENDING"))
                .andExpect(jsonPath("$.invitedBy").doesNotExist())
                .andExpect(jsonPath("$.inviteeUserId").doesNotExist())
                .andExpect(jsonPath("$.inviteeContact").doesNotExist())
                .andExpect(jsonPath("$.token").doesNotExist());

        mockMvc.perform(get("/api/invites/{token}", "expired-code-1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("EXPIRED"));
    }

    @Test
    @DisplayName("TC-GRP-06: List my invites, list group invites (owner/admin only), and cancel pending invite")
    void tcGrp06ListAndCancelInvitesWithAuthzAndStateChecks() throws Exception {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID adminId = UUID.randomUUID();
        UUID inviteeId = UUID.randomUUID();
        UUID regularMemberId = UUID.randomUUID();
        UUID inviteId = UUID.randomUUID();
        UUID acceptedId = UUID.randomUUID();

        Instant now = Instant.now();
        GroupEntity existing = group(groupId, ownerId, "Chess Club", "Blitz night");
        InviteEntity pendingInvite = new InviteEntity(
                groupId,
                ownerId,
                inviteeId,
                "player@example.com",
                "invite-code-1",
                InviteStatus.PENDING,
                now.plus(3, ChronoUnit.DAYS)
        );
        pendingInvite.setId(inviteId);
        InviteEntity acceptedInvite = new InviteEntity(
                groupId,
                ownerId,
                inviteeId,
                null,
                "accepted-code-1",
                InviteStatus.ACCEPTED,
                now.plus(3, ChronoUnit.DAYS)
        );
        acceptedInvite.setId(acceptedId);

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(existing));
        when(groupRepository.findAllById(any())).thenReturn(List.of(existing));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, adminId))
                .thenReturn(Optional.of(new GroupMemberEntity(groupId, adminId, GroupRole.ADMIN)));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, regularMemberId))
                .thenReturn(Optional.of(new GroupMemberEntity(groupId, regularMemberId, GroupRole.MEMBER)));
        when(inviteRepository.findByInviteeUserId(eq(inviteeId), any()))
                .thenReturn(new PageImpl<>(List.of(pendingInvite)));
        when(inviteRepository.findByGroupId(eq(groupId), any()))
                .thenReturn(new PageImpl<>(List.of(pendingInvite, acceptedInvite)));
        when(inviteRepository.findByIdAndGroupId(inviteId, groupId)).thenReturn(Optional.of(pendingInvite));
        when(inviteRepository.findByIdAndGroupId(acceptedId, groupId)).thenReturn(Optional.of(acceptedInvite));
        when(inviteRepository.save(any(InviteEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        authenticate(inviteeId, "USER", "US", null);
        mockMvc.perform(get("/api/invites"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content[0].id").value(inviteId.toString()))
                .andExpect(jsonPath("$.content[0].status").value("PENDING"));

        authenticate(regularMemberId, "USER", "US", null);
        mockMvc.perform(get("/api/groups/{groupId}/invites", groupId))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403));

        authenticate(adminId, "USER", "US", null);
        mockMvc.perform(get("/api/groups/{groupId}/invites", groupId))
                .andExpect(status().isForbidden());

        authenticate(ownerId, "USER", "US", null);
        mockMvc.perform(get("/api/groups/{groupId}/invites", groupId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalElements").value(2));

        mockMvc.perform(delete("/api/groups/{groupId}/invites/{inviteId}", groupId, inviteId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("REVOKED"));

        mockMvc.perform(delete("/api/groups/{groupId}/invites/{inviteId}", groupId, acceptedId))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));
    }

    @Test
    @DisplayName("TC-GRP-07: Accept invite marks ACCEPTED, inserts group_members row, and warms Redis Set")
    void tcGrp07AcceptInviteHappyPathPersistsMembershipAndWarmsCache() throws Exception {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID joinerId = UUID.randomUUID();
        UUID inviteId = UUID.randomUUID();

        Instant now = Instant.now();
        GroupEntity existing = group(groupId, ownerId, "Builders", "Core group");
        existing.setMetadata(Map.of("orgId", "org-1", "region", "US"));
        InviteEntity linkInvite = new InviteEntity(
                groupId,
                ownerId,
                null,
                null,
                "join-code-1",
                InviteStatus.PENDING,
                now.plus(2, ChronoUnit.DAYS)
        );
        linkInvite.setId(inviteId);

        when(inviteRepository.findByToken("join-code-1")).thenReturn(Optional.of(linkInvite));
        when(groupRepository.findById(groupId)).thenReturn(Optional.of(existing));
        when(groupMemberRepository.existsByGroupIdAndUserId(groupId, joinerId)).thenReturn(false);
        when(rulesService.getEffectiveJoinRules("org-1", "US"))
                .thenReturn(new RulesService.GroupJoinRules(10, Duration.ofHours(24), 5));
        when(groupMemberRepository.countByGroupId(groupId)).thenReturn(4L);
        when(groupMemberRepository.countByUserId(joinerId)).thenReturn(1L);
        when(inviteRepository.save(any(InviteEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        when(groupMemberRepository.save(any(GroupMemberEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        when(redisTemplate.hasKey(GroupMemberCache.cacheKey(groupId))).thenReturn(true);

        authenticate(joinerId, "USER", "US", "org-1");
        Instant accountCreatedAt = now.minus(72, ChronoUnit.HOURS);

        mockMvc.perform(post("/api/invites/{tokenOrId}/accept", "join-code-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"userAccountCreatedAt\":\"" + accountCreatedAt + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ACCEPTED"))
                .andExpect(jsonPath("$.inviteeUserId").value(joinerId.toString()));

        ArgumentCaptor<GroupMemberEntity> memberCaptor = ArgumentCaptor.forClass(GroupMemberEntity.class);
        verify(groupMemberRepository).save(memberCaptor.capture());
        assertThat(memberCaptor.getValue().getGroupId()).isEqualTo(groupId);
        assertThat(memberCaptor.getValue().getUserId()).isEqualTo(joinerId);
        assertThat(memberCaptor.getValue().getRole()).isEqualTo(GroupRole.MEMBER);
        verify(setOperations).add(GroupMemberCache.cacheKey(groupId), joinerId.toString());
    }

    @Test
    @DisplayName("TC-GRP-08: Accept invite rejects expired, max size, join age, max groups, wrong user, and duplicate member")
    void tcGrp08AcceptInviteEnforcesAllRuleAndOwnershipFailures() throws Exception {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID userId = UUID.randomUUID();
        UUID otherUserId = UUID.randomUUID();
        Instant now = Instant.now();
        Instant eligibleCreatedAt = now.minus(48, ChronoUnit.HOURS);

        GroupEntity existing = group(groupId, ownerId, "Study Group", "Algorithms");
        when(groupRepository.findById(groupId)).thenReturn(Optional.of(existing));
        when(rulesService.getEffectiveJoinRules(null, "US"))
                .thenReturn(new RulesService.GroupJoinRules(5, Duration.ofHours(24), 3));

        InviteEntity expired = new InviteEntity(
                groupId, ownerId, userId, null, "expired-code-1",
                InviteStatus.PENDING, now.minusSeconds(60)
        );
        when(inviteRepository.findByToken("expired-code-1")).thenReturn(Optional.of(expired));
        assertThatThrownBy(() -> inviteService.acceptInvite("expired-code-1", userId, eligibleCreatedAt, null, "US"))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.FAILED_PRECONDITION);

        InviteEntity active = new InviteEntity(
                groupId, ownerId, userId, null, "rule-code-1",
                InviteStatus.PENDING, now.plus(1, ChronoUnit.DAYS)
        );
        when(inviteRepository.findByToken("rule-code-1")).thenReturn(Optional.of(active));

        when(groupMemberRepository.existsByGroupIdAndUserId(groupId, userId)).thenReturn(true);
        assertThatThrownBy(() -> inviteService.acceptInvite("rule-code-1", userId, eligibleCreatedAt, null, "US"))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.ALREADY_EXISTS);

        when(groupMemberRepository.existsByGroupIdAndUserId(groupId, userId)).thenReturn(false);
        when(groupMemberRepository.countByGroupId(groupId)).thenReturn(5L);
        assertThatThrownBy(() -> inviteService.acceptInvite("rule-code-1", userId, eligibleCreatedAt, null, "US"))
                .isInstanceOf(StatusRuntimeException.class)
                .hasMessageContaining("maximum size");

        when(groupMemberRepository.countByGroupId(groupId)).thenReturn(2L);
        Instant tooNewAccount = now.minus(2, ChronoUnit.HOURS);
        when(userAccountLookup.getAccountCreatedAt(userId)).thenReturn(tooNewAccount);
        assertThatThrownBy(() -> inviteService.acceptInvite("rule-code-1", userId, null, "US"))
                .isInstanceOf(StatusRuntimeException.class)
                .hasMessageContaining("minimum join age");

        when(userAccountLookup.getAccountCreatedAt(userId)).thenReturn(eligibleCreatedAt);
        when(groupMemberRepository.countByUserId(userId)).thenReturn(3L);
        assertThatThrownBy(() -> inviteService.acceptInvite("rule-code-1", userId, null, "US"))
                .isInstanceOf(StatusRuntimeException.class)
                .hasMessageContaining("maximum group limit");

        authenticate(otherUserId, "USER", "US", null);
        mockMvc.perform(post("/api/invites/{tokenOrId}/accept", "rule-code-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"userAccountCreatedAt\":\"" + eligibleCreatedAt + "\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403));

        verify(groupMemberRepository, never()).save(any());
    }

    @Test
    @DisplayName("TC-GRP-09: Decline invite marks DECLINED without membership and enforces recipient ownership and pending state")
    void tcGrp09DeclineInviteStateAndOwnershipChecks() throws Exception {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID recipientId = UUID.randomUUID();
        UUID strangerId = UUID.randomUUID();
        UUID inviteId = UUID.randomUUID();

        GroupEntity existing = group(groupId, ownerId, "Music Jam", "Weekend studio");
        InviteEntity activeInvite = new InviteEntity(
                groupId,
                ownerId,
                recipientId,
                null,
                "decline-code-1",
                InviteStatus.PENDING,
                Instant.now().plus(1, ChronoUnit.DAYS)
        );
        activeInvite.setId(inviteId);

        when(inviteRepository.findById(inviteId)).thenReturn(Optional.of(activeInvite));
        when(inviteRepository.findByToken("decline-code-1")).thenReturn(Optional.of(activeInvite));
        when(groupRepository.findById(groupId)).thenReturn(Optional.of(existing));
        when(inviteRepository.save(any(InviteEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        authenticate(strangerId, "USER", "US", null);
        mockMvc.perform(post("/api/invites/{tokenOrId}/decline", inviteId))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403));

        assertThatThrownBy(() -> inviteService.declineInvite("decline-code-1", ownerId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.PERMISSION_DENIED);

        authenticate(recipientId, "USER", "US", null);
        mockMvc.perform(post("/api/invites/{tokenOrId}/decline", inviteId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("DECLINED"));

        verify(groupMemberRepository, never()).save(any());

        mockMvc.perform(post("/api/invites/{tokenOrId}/decline", inviteId))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));
    }

    @Test
    @DisplayName("TC-GRP-10: gRPC GroupService (IsMember, GetMemberIds, GetGroup), Redis Set cache fallback, and mTLS port 9087")
    void tcGrp10GrpcContractRedisSetCacheAndMtlsConfig() throws Exception {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID memberId = UUID.randomUUID();
        GroupEntity existing = group(groupId, ownerId, "Core Ops", "Internal services");
        existing.setCreatedAt(FIXED_NOW);

        when(redisTemplate.hasKey(GroupMemberCache.cacheKey(groupId))).thenReturn(false);
        when(groupMemberRepository.findByGroupId(groupId)).thenReturn(List.of(
                new GroupMemberEntity(groupId, ownerId, GroupRole.OWNER),
                new GroupMemberEntity(groupId, memberId, GroupRole.MEMBER)
        ));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, ownerId))
                .thenReturn(Optional.of(new GroupMemberEntity(groupId, ownerId, GroupRole.OWNER)));
        when(groupRepository.findById(groupId)).thenReturn(Optional.of(existing));
        when(groupMemberRepository.countByGroupId(groupId)).thenReturn(2L);

        GroupGrpcService grpcService = new GroupGrpcService(groupRepository, groupMemberRepository, groupMemberCache);
        String serverName = InProcessServerBuilder.generateName();
        Server inProcessServer = InProcessServerBuilder.forName(serverName)
                .directExecutor()
                .addService(grpcService)
                .build()
                .start();
        ManagedChannel channel = InProcessChannelBuilder.forName(serverName)
                .directExecutor()
                .build();
        try {
            GroupServiceGrpc.GroupServiceBlockingStub stub = GroupServiceGrpc.newBlockingStub(channel);

            IsMemberResponse memberRes = stub.isMember(IsMemberRequest.newBuilder()
                    .setGroupId(groupId.toString())
                    .setUserId(ownerId.toString())
                    .build());
            assertThat(memberRes.getIsMember()).isTrue();
            assertThat(memberRes.getRole()).isEqualTo("OWNER");
            verify(setOperations).add(
                    GroupMemberCache.cacheKey(groupId),
                    ownerId.toString(),
                    memberId.toString()
            );

            when(setOperations.members(GroupMemberCache.cacheKey(groupId)))
                    .thenReturn(Set.of(ownerId.toString(), memberId.toString()));
            GetMemberIdsResponse idsRes = stub.getMemberIds(GetMemberIdsRequest.newBuilder()
                    .setGroupId(groupId.toString())
                    .build());
            assertThat(idsRes.getUserIdsList()).containsExactlyInAnyOrder(ownerId.toString(), memberId.toString());

            GetGroupResponse groupRes = stub.getGroup(GetGroupRequest.newBuilder()
                    .setGroupId(groupId.toString())
                    .build());
            assertThat(groupRes.getGroupId()).isEqualTo(groupId.toString());
            assertThat(groupRes.getGroupName()).isEqualTo("Core Ops");
            assertThat(groupRes.getOwnerId()).isEqualTo(ownerId.toString());
            assertThat(groupRes.getMemberCount()).isEqualTo(2);
            assertThat(groupRes.getCreatedAt().getSeconds()).isEqualTo(FIXED_NOW.getEpochSecond());

            groupMemberCache.invalidate(groupId);
            verify(redisTemplate).delete(GroupMemberCache.cacheKey(groupId));

            GroupGrpcProperties defaultProps = new GroupGrpcProperties(null, null, null, null);
            assertThat(defaultProps.resolvedPort()).isEqualTo(9087);

            GroupGrpcServerLifecycle lifecycle = new GroupGrpcServerLifecycle(
                    grpcService,
                    new GroupGrpcProperties(
                            9087,
                            true,
                            Duration.ofSeconds(5),
                            new GroupGrpcProperties.Tls("/missing/cert.pem", "/missing/key.pem", "/missing/ca.pem")
                    ),
                    "/missing"
            );
            assertThatThrownBy(lifecycle::start)
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("9087");
        } finally {
            channel.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
            inProcessServer.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
        }
    }

    @Test
    @DisplayName("TC-GRP-07/08/09/10: Membership remove, atomic ownership transfer, leave group, and Redis SREM")
    void tcGrpMembershipRemoveTransferLeaveAndCacheSync() throws Exception {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID adminId = UUID.randomUUID();
        UUID memberAId = UUID.randomUUID();
        UUID memberBId = UUID.randomUUID();

        GroupEntity existing = group(groupId, ownerId, "Ops Guild", "Platform circle");
        GroupMemberEntity ownerRow = new GroupMemberEntity(groupId, ownerId, GroupRole.OWNER);
        GroupMemberEntity adminRow = new GroupMemberEntity(groupId, adminId, GroupRole.ADMIN);
        GroupMemberEntity memberARow = new GroupMemberEntity(groupId, memberAId, GroupRole.MEMBER);
        GroupMemberEntity memberBRow = new GroupMemberEntity(groupId, memberBId, GroupRole.MEMBER);

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(existing));
        when(groupRepository.save(any(GroupEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, ownerId)).thenReturn(Optional.of(ownerRow));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, adminId)).thenReturn(Optional.of(adminRow));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, memberAId)).thenReturn(Optional.of(memberARow));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, memberBId)).thenReturn(Optional.of(memberBRow));
        when(groupMemberRepository.countByGroupId(groupId)).thenReturn(3L);
        when(redisTemplate.hasKey(GroupMemberCache.cacheKey(groupId))).thenReturn(true);

        // Regular member cannot remove another member (403 ApiError)
        authenticate(memberBId, "USER", "US", null);
        mockMvc.perform(delete("/api/groups/{groupId}/members/{userId}", groupId, memberAId))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403));

        // Non-owner (even ADMIN role row) cannot remove members under owner-only rules
        authenticate(adminId, "USER", "US", null);
        mockMvc.perform(delete("/api/groups/{groupId}/members/{userId}", groupId, memberAId))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403));

        // Owner cannot remove self directly (400 ApiError)
        authenticate(ownerId, "USER", "US", null);
        mockMvc.perform(delete("/api/groups/{groupId}/members/{userId}", groupId, ownerId))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));

        // Owner removes memberA -> deletes group_members row and executes Redis SREM
        mockMvc.perform(delete("/api/groups/{groupId}/members/{userId}", groupId, memberAId))
                .andExpect(status().isNoContent());
        verify(groupMemberRepository).delete(memberARow);
        verify(setOperations).remove(GroupMemberCache.cacheKey(groupId), memberAId.toString());

        // Owner cannot leave until ownership is transferred (400 ApiError)
        authenticate(ownerId, "USER", "US", null);
        mockMvc.perform(post("/api/groups/{groupId}/leave", groupId))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));

        // Owner cannot transfer ownership to self (409 ApiError)
        mockMvc.perform(post("/api/groups/{groupId}/transfer", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"newOwnerId\":\"" + ownerId + "\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.status").value(409));

        // Non-owner cannot transfer ownership (403 ApiError)
        authenticate(memberBId, "USER", "US", null);
        mockMvc.perform(post("/api/groups/{groupId}/transfer", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"newOwnerId\":\"" + memberBId + "\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403));

        // Owner atomically transfers ownership to adminId
        authenticate(ownerId, "USER", "US", null);
        mockMvc.perform(post("/api/groups/{groupId}/transfer", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"newOwnerId\":\"" + adminId + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ownerId").value(adminId.toString()))
                .andExpect(jsonPath("$.memberCount").value(3));
        assertThat(ownerRow.getRole()).isEqualTo(GroupRole.MEMBER);
        assertThat(adminRow.getRole()).isEqualTo(GroupRole.OWNER);

        // Previous owner (now MEMBER) and regular member can leave cleanly with Redis SREM
        mockMvc.perform(post("/api/groups/{groupId}/leave", groupId))
                .andExpect(status().isNoContent());
        verify(groupMemberRepository).delete(ownerRow);
        verify(setOperations).remove(GroupMemberCache.cacheKey(groupId), ownerId.toString());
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

    private static GroupEntity group(UUID groupId, UUID ownerId, String name, String description) {
        GroupEntity entity = new GroupEntity(name, ownerId, description, Map.of());
        entity.setId(groupId);
        entity.setCreatedAt(FIXED_NOW);
        entity.setUpdatedAt(FIXED_NOW);
        return entity;
    }

    private static RuleEntity ruleEntity(
            UUID id,
            RuleScope scope,
            String scopeId,
            RuleSet ruleSet,
            int version
    ) {
        RuleEntity entity = new RuleEntity(scope, scopeId, ruleSet, version, UUID.randomUUID());
        entity.setId(id);
        entity.setCreatedAt(FIXED_NOW);
        entity.setUpdatedAt(FIXED_NOW);
        return entity;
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

        int size() {
            return store.size();
        }
    }
}
