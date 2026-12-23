package com.circleup.group;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.hasItem;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.common.error.GlobalExceptionHandler;
import com.circleup.common.rules.RedisRulesCache;
import com.circleup.common.rules.RuleContext;
import com.circleup.common.rules.RuleResolver;
import com.circleup.common.rules.RuleScope;
import com.circleup.common.rules.RuleSet;
import com.circleup.common.security.CurrentUser;
import com.circleup.group.group.GroupEntity;
import com.circleup.group.group.GroupMemberEntity;
import com.circleup.group.group.GroupMemberRepository;
import com.circleup.group.group.GroupRepository;
import com.circleup.group.group.GroupRequestExceptionHandler;
import com.circleup.group.group.GroupRole;
import com.circleup.group.grpc.GroupMemberCache;
import com.circleup.group.invites.CreateInviteRequest;
import com.circleup.group.invites.InviteChannel;
import com.circleup.group.invites.InviteController;
import com.circleup.group.invites.InviteEntity;
import com.circleup.group.invites.InviteRepository;
import com.circleup.group.invites.InviteResponse;
import com.circleup.group.invites.InviteService;
import com.circleup.group.invites.InviteStatus;
import com.circleup.group.rules.AdminRulesController;
import com.circleup.group.rules.AuditLogEntity;
import com.circleup.group.rules.AuditLogRepository;
import com.circleup.group.rules.RedisRulesCacheInvalidator;
import com.circleup.group.rules.RuleEntity;
import com.circleup.group.rules.RuleRepository;
import com.circleup.group.rules.RulesService;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.redis.core.Cursor;
import org.springframework.data.redis.core.ScanOptions;
import org.springframework.data.redis.core.SetOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.method.annotation.AuthenticationPrincipalArgumentResolver;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/**
 * A-24 [part 5 of 7] {@code TC-GRP-01} to {@code TC-GRP-10} coverage focusing on invite
 * expiration/duplicate/revoke/decline edge cases, rule resolver boundary values (min account age,
 * max group size, max groups per user), and Redis rules/member cache hit/miss/invalidation.
 */
class GroupTcGrpPart5InvitesRulesAndCacheTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-23T06:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);

    private InviteRepository inviteRepository;
    private GroupRepository groupRepository;
    private GroupMemberRepository groupMemberRepository;
    private RuleRepository ruleRepository;
    private AuditLogRepository auditLogRepository;
    private StringRedisTemplate redisTemplate;
    private ValueOperations<String, String> valueOperations;
    private SetOperations<String, String> setOperations;

    private RedisRulesCache rulesCache;
    private RulesService rulesService;
    private GroupMemberCache groupMemberCache;
    private InviteService inviteService;
    private MockMvc mockMvc;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        inviteRepository = mock(InviteRepository.class);
        groupRepository = mock(GroupRepository.class);
        groupMemberRepository = mock(GroupMemberRepository.class);
        ruleRepository = mock(RuleRepository.class);
        auditLogRepository = mock(AuditLogRepository.class);
        redisTemplate = mock(StringRedisTemplate.class);
        valueOperations = mock(ValueOperations.class);
        setOperations = mock(SetOperations.class);
        when(redisTemplate.opsForValue()).thenReturn(valueOperations);
        when(redisTemplate.opsForSet()).thenReturn(setOperations);

        rulesCache = new RedisRulesCache(redisTemplate, Duration.ofMinutes(15));
        RuleResolver ruleResolver = new RuleResolver(
                (scope, scopeId) -> ruleRepository.findRule(scope, scopeId).map(RuleEntity::getRules),
                rulesCache
        );
        RedisRulesCacheInvalidator invalidator = new RedisRulesCacheInvalidator(rulesCache, redisTemplate);
        rulesService = new RulesService(
                ruleRepository,
                auditLogRepository,
                ruleResolver,
                invalidator,
                FIXED_CLOCK,
                Duration.ofHours(24),
                5
        );
        groupMemberCache = new GroupMemberCache(redisTemplate, groupMemberRepository, Duration.ofMinutes(15));
        inviteService = new InviteService(
                inviteRepository,
                groupRepository,
                groupMemberRepository,
                rulesService,
                groupMemberCache
        );

        InviteController inviteController = new InviteController(inviteService);
        AdminRulesController adminRulesController = new AdminRulesController(rulesService);
        mockMvc = MockMvcBuilders.standaloneSetup(inviteController, adminRulesController)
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
    @DisplayName("TC-GRP-04/05/06 Edge: Invite creation conflicts/validation, status filters, preview 404, and revoke guards")
    void tcGrp04To06InviteValidationDuplicateAndRevokeEdgeCases() throws Exception {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID existingMemberId = UUID.randomUUID();
        UUID otherUserId = UUID.randomUUID();

        GroupEntity group = new GroupEntity("Hikers Club", ownerId, "Mountain trails", Map.of());
        group.setId(groupId);
        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(groupMemberRepository.existsByGroupIdAndUserId(groupId, existingMemberId)).thenReturn(true);
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, otherUserId)).thenReturn(Optional.empty());

        // Self-invite and invalid contact/expiration payloads rejected with 400
        assertThatThrownBy(() -> inviteService.createInvite(
                groupId,
                new CreateInviteRequest(InviteChannel.EMAIL, "owner@circleup.test", ownerId, null, 24),
                ownerId
        )).isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("Cannot invite yourself");

        assertThatThrownBy(() -> inviteService.createInvite(
                groupId,
                new CreateInviteRequest(InviteChannel.LINK, "should-not-exist", null, null, null),
                ownerId
        )).isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("omitted for LINK");

        assertThatThrownBy(() -> inviteService.createInvite(
                groupId,
                new CreateInviteRequest(
                        InviteChannel.LINK,
                        null,
                        null,
                        Instant.now().plusSeconds(3600),
                        12
                ),
                ownerId
        )).isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("not both");

        // Inviting an already-enrolled member returns ALREADY_EXISTS -> 409 CONFLICT
        authenticate(ownerId, "USER");
        mockMvc.perform(post("/api/groups/{groupId}/invites", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "channel": "EMAIL",
                                  "contact": "Friend@Example.com",
                                  "inviteeUserId": "%s",
                                  "expiresInHours": 24
                                }
                                """.formatted(existingMemberId)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.status").value(409));

        // Invalid phone number returns 400 BAD_REQUEST
        mockMvc.perform(post("/api/groups/{groupId}/invites", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "channel": "PHONE",
                                  "contact": "abc-123"
                                }
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));

        // Blank expiresAt in the past returns 400 BAD_REQUEST
        mockMvc.perform(post("/api/groups/{groupId}/invites", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "channel": "LINK",
                                  "expiresAt": "2020-01-01T00:00:00Z"
                                }
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));

        // Preview missing token returns 404
        when(inviteRepository.findByToken("missing-tok")).thenReturn(Optional.empty());
        mockMvc.perform(get("/api/invites/{token}", "missing-tok"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.status").value(404));

        // Revoking already expired or accepted invite fails precondition (400), and cross-group returns 404
        UUID expiredInviteId = UUID.randomUUID();
        InviteEntity timeExpired = new InviteEntity(
                groupId,
                ownerId,
                null,
                null,
                "tok-exp",
                InviteStatus.PENDING,
                Instant.now().minusSeconds(60)
        );
        timeExpired.setId(expiredInviteId);
        timeExpired.setCreatedAt(Instant.now().minusSeconds(3600));
        when(inviteRepository.findByIdAndGroupId(expiredInviteId, groupId)).thenReturn(Optional.of(timeExpired));

        mockMvc.perform(delete("/api/groups/{groupId}/invites/{inviteId}", groupId, expiredInviteId))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Only pending invites can be revoked; current status is EXPIRED"));

        UUID wrongGroupInviteId = UUID.randomUUID();
        when(inviteRepository.findByIdAndGroupId(wrongGroupInviteId, groupId)).thenReturn(Optional.empty());
        mockMvc.perform(delete("/api/groups/{groupId}/invites/{inviteId}", groupId, wrongGroupInviteId))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.status").value(404));

        // Non-owner/non-admin listing group invites is rejected with 403
        authenticate(otherUserId, "USER");
        mockMvc.perform(get("/api/groups/{groupId}/invites", groupId))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403));

        // List my invites handles EXPIRED status filter and derives effective EXPIRED status
        when(inviteRepository.findExpiredByInviteeUserId(eq(otherUserId), any(Instant.class), any(PageRequest.class)))
                .thenReturn(new PageImpl<>(List.of(timeExpired), PageRequest.of(0, 20), 1));
        when(groupRepository.findAllById(List.of(groupId))).thenReturn(List.of(group));

        Page<InviteResponse> myExpired = inviteService.listMyInvites(
                otherUserId,
                InviteStatus.EXPIRED,
                PageRequest.of(0, 20)
        );
        assertThat(myExpired.getTotalElements()).isEqualTo(1);
        assertThat(myExpired.getContent().getFirst().status()).isEqualTo(InviteStatus.EXPIRED);
    }

    @Test
    @DisplayName("TC-GRP-08/09 Edge: Decline ownership/state checks and accept boundary rules (max size, min age, max groups)")
    void tcGrp08And09DeclineEdgeCasesAndAcceptRuleBoundaries() throws Exception {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID targetUserId = UUID.randomUUID();
        UUID wrongUserId = UUID.randomUUID();

        GroupEntity group = new GroupEntity(
                "Alpine Club",
                ownerId,
                "High peaks",
                Map.of("orgId", "org-peak", "region", "EU")
        );
        group.setId(groupId);

        // Configure effective rules: global maxGroupSize=50 overridden by org-peak maxGroupSize=3
        when(ruleRepository.findRule(RuleScope.GLOBAL, null))
                .thenReturn(Optional.of(ruleEntity(RuleScope.GLOBAL, null, RuleSet.builder().maxGroupSize(50).build(), 1)));
        when(ruleRepository.findRule(RuleScope.REGION, "EU")).thenReturn(Optional.empty());
        when(ruleRepository.findRule(RuleScope.ORG, "org-peak"))
                .thenReturn(Optional.of(ruleEntity(RuleScope.ORG, "org-peak", RuleSet.builder().maxGroupSize(3).build(), 2)));

        // Creator cannot decline own invite -> 403
        InviteEntity directedInvite = new InviteEntity(
                groupId,
                ownerId,
                targetUserId,
                "target@circleup.test",
                "tok-directed",
                InviteStatus.PENDING,
                Instant.now().plusSeconds(3600)
        );
        directedInvite.setId(UUID.randomUUID());
        directedInvite.setCreatedAt(Instant.now().minusSeconds(60));
        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(inviteRepository.findByToken("tok-directed")).thenReturn(Optional.of(directedInvite));

        authenticate(ownerId, "USER");
        mockMvc.perform(post("/api/invites/{tokenOrId}/decline", "tok-directed"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403));

        // Non-intended recipient cannot decline or accept -> 403
        authenticate(wrongUserId, "USER");
        mockMvc.perform(post("/api/invites/{tokenOrId}/decline", "tok-directed"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403));

        // Missing or future account creation date rejected on accept -> 400
        authenticate(targetUserId, "USER");
        mockMvc.perform(post("/api/invites/{tokenOrId}/accept", "tok-directed")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("userAccountCreatedAt is required"));

        assertThatThrownBy(() -> inviteService.acceptInvite(
                "tok-directed",
                targetUserId,
                Instant.now().plusSeconds(300)
        )).isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("future");

        // Boundary 1: memberCount == maxGroupSize (3 == 3) rejects with FAILED_PRECONDITION
        when(groupMemberRepository.existsByGroupIdAndUserId(groupId, targetUserId)).thenReturn(false);
        when(groupMemberRepository.countByGroupId(groupId)).thenReturn(3L);
        Instant eligibleCreatedAt = Instant.now().minus(Duration.ofHours(25));

        assertThatThrownBy(() -> inviteService.acceptInvite("tok-directed", targetUserId, eligibleCreatedAt))
                .isInstanceOf(StatusRuntimeException.class)
                .satisfies(ex -> {
                    StatusRuntimeException sre = (StatusRuntimeException) ex;
                    assertThat(sre.getStatus().getCode()).isEqualTo(Status.Code.FAILED_PRECONDITION);
                    assertThat(sre.getStatus().getDescription()).contains("maximum size of 3");
                });

        // Boundary 2: accountAge slightly under 24h (23h 59m) rejected even when memberCount = maxGroupSize - 1
        when(groupMemberRepository.countByGroupId(groupId)).thenReturn(2L);
        Instant tooYoungCreatedAt = Instant.now().minus(Duration.ofHours(23).plusMinutes(59));
        assertThatThrownBy(() -> inviteService.acceptInvite("tok-directed", targetUserId, tooYoungCreatedAt))
                .isInstanceOf(StatusRuntimeException.class)
                .satisfies(ex -> {
                    StatusRuntimeException sre = (StatusRuntimeException) ex;
                    assertThat(sre.getStatus().getCode()).isEqualTo(Status.Code.FAILED_PRECONDITION);
                    assertThat(sre.getStatus().getDescription()).contains("minimum join age");
                });

        // Boundary 3: userGroupCount == maxGroupsPerUser (5 == 5) rejected
        when(groupMemberRepository.countByUserId(targetUserId)).thenReturn(5L);
        assertThatThrownBy(() -> inviteService.acceptInvite("tok-directed", targetUserId, eligibleCreatedAt))
                .isInstanceOf(StatusRuntimeException.class)
                .satisfies(ex -> {
                    StatusRuntimeException sre = (StatusRuntimeException) ex;
                    assertThat(sre.getStatus().getCode()).isEqualTo(Status.Code.FAILED_PRECONDITION);
                    assertThat(sre.getStatus().getDescription()).contains("maximum group limit of 5");
                });

        // Exact passing boundary: memberCount == 2 (< 3), userGroupCount == 4 (< 5), age >= 24h -> ACCEPTED + SADD
        UUID inviteUuid = directedInvite.getId();
        when(inviteRepository.findById(inviteUuid)).thenReturn(Optional.of(directedInvite));
        when(groupMemberRepository.countByUserId(targetUserId)).thenReturn(4L);
        when(inviteRepository.save(any(InviteEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        when(groupMemberRepository.save(any(GroupMemberEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        String memberCacheKey = GroupMemberCache.cacheKey(groupId);
        when(redisTemplate.hasKey(memberCacheKey)).thenReturn(true);

        mockMvc.perform(post("/api/invites/{tokenOrId}/accept", inviteUuid)
                        .header("X-User-Created-At", eligibleCreatedAt.toString()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ACCEPTED"))
                .andExpect(jsonPath("$.inviteeUserId").value(targetUserId.toString()));

        verify(setOperations).add(memberCacheKey, targetUserId.toString());
    }

    @Test
    @DisplayName("TC-GRP-01/07/10 Cache: Rules cache hit/miss/corrupt/invalidation and GroupMemberCache hit/miss/eviction")
    @SuppressWarnings("unchecked")
    void tcGrp01And10RedisRulesAndMemberCacheLifecycle() throws Exception {
        UUID adminId = UUID.randomUUID();
        RuleContext context = RuleContext.of("org-alpha", "US");

        // Rules cache miss with corrupt JSON falls back cleanly to DB precedence and caches merged RuleSet
        when(valueOperations.get(anyString())).thenReturn("{corrupt-json");
        when(ruleRepository.findRule(RuleScope.GLOBAL, null))
                .thenReturn(Optional.of(ruleEntity(RuleScope.GLOBAL, null, new RuleSet(2, 40, 13, 90, 10, 8), 1)));
        when(ruleRepository.findRule(RuleScope.REGION, "US"))
                .thenReturn(Optional.of(ruleEntity(RuleScope.REGION, "US", RuleSet.builder().maxGroupSize(30).maxCallUsers(12).build(), 1)));
        when(ruleRepository.findRule(RuleScope.ORG, "org-alpha"))
                .thenReturn(Optional.of(ruleEntity(RuleScope.ORG, "org-alpha", RuleSet.builder().maxGroupSize(20).build(), 1)));

        RuleSet resolved = rulesService.getEffectiveRules("org-alpha", "US");
        assertThat(resolved.maxGroupSize()).isEqualTo(20); // org > region > global
        assertThat(resolved.maxCallUsers()).isEqualTo(12); // region > global
        assertThat(resolved.maxImageMb()).isEqualTo(10);   // global fallback
        verify(valueOperations).set(anyString(), anyString(), eq(Duration.ofMinutes(15)));

        // Rules cache hit avoids DB queries on second read
        RuleSet cachedOverride = new RuleSet(2, 25, 13, 90, 12, 16);
        String cachedJson = """
                {"minGroupSize":2,"maxGroupSize":25,"minAge":13,"maxAge":90,"maxImageMb":12,"maxCallUsers":16}
                """;
        when(valueOperations.get(rulesCache.buildKey(context))).thenReturn(cachedJson);
        RulesService.GroupJoinRules joinRules = rulesService.getEffectiveJoinRules("org-alpha", "US");
        assertThat(joinRules.maxGroupSize()).isEqualTo(cachedOverride.maxGroupSize());
        assertThat(joinRules.minAccountAge()).isEqualTo(Duration.ofHours(24));
        assertThat(joinRules.maxGroupsPerUser()).isEqualTo(5);

        // Rule update saves audit_log, evicts org cache keys via SCAN + DELETE, and handles controller errors
        Cursor<String> cursor = mock(Cursor.class);
        when(cursor.hasNext()).thenReturn(true, false);
        when(cursor.next()).thenReturn(rulesCache.buildKey(context));
        when(redisTemplate.scan(any(ScanOptions.class))).thenReturn(cursor);
        when(ruleRepository.save(any(RuleEntity.class))).thenAnswer(inv -> {
            RuleEntity e = inv.getArgument(0);
            if (e.getId() == null) {
                e.setId(UUID.randomUUID());
            }
            return e;
        });

        authenticate(adminId, "ADMIN");
        mockMvc.perform(put("/api/admin/rules")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "scope": "ORG",
                                  "scopeId": "org-alpha",
                                  "rules": {
                                    "maxGroupSize": 18
                                  }
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.scope").value("ORG"))
                .andExpect(jsonPath("$.version").value(2));

        verify(auditLogRepository).save(any(AuditLogEntity.class));
        verify(redisTemplate).delete(List.of(rulesCache.buildKey(context)));

        // Controller validation on invalid/missing scope and missing rule row
        mockMvc.perform(get("/api/admin/rules").param("scope", "TEAM"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));

        when(ruleRepository.findRule(RuleScope.REGION, "AP")).thenReturn(Optional.empty());
        mockMvc.perform(get("/api/admin/rules")
                        .param("scope", "REGION")
                        .param("scopeId", "AP"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.status").value(404));

        // GroupMemberCache: DB miss -> SADD warm -> Redis hit -> SREM -> DEL fallback on Redis timeout
        UUID groupId = UUID.randomUUID();
        UUID u1 = UUID.fromString("00000000-0000-0000-0000-000000000010");
        UUID u2 = UUID.fromString("00000000-0000-0000-0000-000000000020");
        String memberKey = GroupMemberCache.cacheKey(groupId);

        when(setOperations.members(memberKey)).thenReturn(Set.of());
        when(groupMemberRepository.findByGroupId(groupId)).thenReturn(List.of(
                new GroupMemberEntity(groupId, u2, GroupRole.MEMBER),
                new GroupMemberEntity(groupId, u1, GroupRole.OWNER)
        ));
        assertThat(groupMemberCache.getMemberIds(groupId)).containsExactly(u1.toString(), u2.toString());
        verify(setOperations).add(memberKey, new String[]{u1.toString(), u2.toString()});

        when(setOperations.isMember(memberKey, u1.toString())).thenReturn(true);
        assertThat(groupMemberCache.isMember(groupId, u1)).isTrue();

        when(redisTemplate.hasKey(memberKey)).thenReturn(true);
        when(setOperations.remove(memberKey, u2.toString())).thenThrow(new QueryTimeoutException("redis timeout"));
        groupMemberCache.removeMember(groupId, u2);
        verify(redisTemplate).delete(memberKey);

        // Cold cache addMember does not write SADD
        UUID coldGroup = UUID.randomUUID();
        when(redisTemplate.hasKey(GroupMemberCache.cacheKey(coldGroup))).thenReturn(false);
        groupMemberCache.addMember(coldGroup, u1);
        verify(setOperations, never()).add(eq(GroupMemberCache.cacheKey(coldGroup)), anyString());
    }

    @Test
    @DisplayName("TC-GRP-01 Edge: AdminRulesController rejects blank GLOBAL scopeId and empty rules payload")
    void tcGrp01AdminRulesValidationEdgeCases() throws Exception {
        UUID adminId = UUID.randomUUID();
        authenticate(adminId, "ADMIN");

        mockMvc.perform(get("/api/admin/rules").param("scope", "GLOBAL").param("scopeId", "extra"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));

        mockMvc.perform(put("/api/admin/rules")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "scope": "REGION",
                                  "scopeId": "EU",
                                  "rules": {}
                                }
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));

        mockMvc.perform(put("/api/admin/rules")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "scope": "GLOBAL",
                                  "rules": {
                                    "minGroupSize": 2,
                                    "maxGroupSize": 50
                                  }
                                }
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.message").value("All rule fields are required when updating GLOBAL scope"));

        mockMvc.perform(put("/api/admin/rules")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "scope": "GLOBAL"
                                }
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors[*].field", hasItem("rules")))
                .andExpect(jsonPath("$.status").value(400));

        verifyNoInteractions(auditLogRepository);
    }

    private static RuleEntity ruleEntity(RuleScope scope, String scopeId, RuleSet rules, int version) {
        RuleEntity entity = new RuleEntity(scope, scopeId, rules, version, UUID.randomUUID());
        entity.setId(UUID.randomUUID());
        entity.setCreatedAt(FIXED_NOW);
        entity.setUpdatedAt(FIXED_NOW);
        return entity;
    }

    private static void authenticate(UUID userId, String role) {
        CurrentUser principal = new CurrentUser(userId, role, "US", "org-alpha");
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(
                principal,
                null,
                List.of(new SimpleGrantedAuthority("ROLE_" + role))
        ));
    }
}
