package com.circleup.group;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.common.error.GlobalExceptionHandler;
import com.circleup.common.security.CurrentUser;
import com.circleup.group.admin.AdminGroupController;
import com.circleup.group.admin.AdminGroupResponse;
import com.circleup.group.admin.AdminGroupService;
import com.circleup.group.cleanup.GroupCleanupClient;
import com.circleup.group.group.CreateGroupRequest;
import com.circleup.group.group.GroupController;
import com.circleup.group.group.GroupEntity;
import com.circleup.group.group.GroupMemberEntity;
import com.circleup.group.group.GroupMemberRepository;
import com.circleup.group.group.GroupRepository;
import com.circleup.group.group.GroupRequestExceptionHandler;
import com.circleup.group.group.GroupResponse;
import com.circleup.group.group.GroupRole;
import com.circleup.group.group.GroupService;
import com.circleup.group.group.UserAccountLookup;
import com.circleup.group.grpc.GroupMemberCache;
import com.circleup.group.invites.InviteController;
import com.circleup.group.invites.InviteEntity;
import com.circleup.group.invites.InviteRepository;
import com.circleup.group.invites.InviteResponse;
import com.circleup.group.invites.InviteService;
import com.circleup.group.invites.InviteStatus;
import com.circleup.group.notifications.NotificationResponse;
import com.circleup.group.notifications.NotificationWebSocketSessionRegistry;
import com.circleup.group.reports.ReportRepository;
import com.circleup.group.reports.ReportStatus;
import com.circleup.group.rules.AuditLogEntity;
import com.circleup.group.rules.AuditLogRepository;
import com.circleup.group.rules.RulesService;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.SetOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.method.annotation.AuthenticationPrincipalArgumentResolver;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;

/**
 * A-24 [part 7 of 7] final {@code TC-GRP-01} to {@code TC-GRP-10} verification suite closing
 * remaining gaps across admin freeze/unfreeze + invite blocking, ownership transfer + leave
 * interactions, idempotent state transitions, and concurrent WebSocket session fan-out without
 * requiring a live Docker daemon.
 */
class GroupTcGrpPart7FinalVerificationTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-23T07:15:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);

    private GroupRepository groupRepository;
    private GroupMemberRepository groupMemberRepository;
    private InviteRepository inviteRepository;
    private ReportRepository reportRepository;
    private AuditLogRepository auditLogRepository;
    private RulesService rulesService;
    private GroupCleanupClient cleanupClient;
    private StringRedisTemplate redisTemplate;
    private SetOperations<String, String> setOperations;
    private GroupMemberCache groupMemberCache;

    private GroupService groupService;
    private UserAccountLookup userAccountLookup;
    private InviteService inviteService;
    private AdminGroupService adminGroupService;
    private MockMvc mockMvc;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        groupRepository = mock(GroupRepository.class);
        groupMemberRepository = mock(GroupMemberRepository.class);
        inviteRepository = mock(InviteRepository.class);
        reportRepository = mock(ReportRepository.class);
        auditLogRepository = mock(AuditLogRepository.class);
        rulesService = mock(RulesService.class);
        userAccountLookup = mock(UserAccountLookup.class);
        when(userAccountLookup.getAccountCreatedAt(any())).thenReturn(FIXED_NOW.minus(Duration.ofDays(10)));
        cleanupClient = mock(GroupCleanupClient.class);
        redisTemplate = mock(StringRedisTemplate.class);
        setOperations = mock(SetOperations.class);
        when(redisTemplate.opsForSet()).thenReturn(setOperations);

        groupMemberCache = new GroupMemberCache(redisTemplate, groupMemberRepository, Duration.ofMinutes(15));
        groupService = new GroupService(
                groupRepository,
                groupMemberRepository,
                groupMemberCache,
                cleanupClient,
                FIXED_CLOCK
        );
        inviteService = new InviteService(
                inviteRepository,
                groupRepository,
                groupMemberRepository,
                rulesService,
                groupMemberCache,
                userAccountLookup
        );
        adminGroupService = new AdminGroupService(
                groupRepository,
                groupMemberRepository,
                reportRepository,
                auditLogRepository,
                groupMemberCache,
                cleanupClient,
                FIXED_CLOCK
        );

        mockMvc = MockMvcBuilders.standaloneSetup(
                        new GroupController(groupService),
                        new InviteController(inviteService),
                        new AdminGroupController(adminGroupService)
                )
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
    @DisplayName("TC-GRP-02/03/04/05 Freeze Interaction: Admin freeze blocks edits, invites, accept, remove, and transfer; unfreeze restores; duplicate returns 409")
    void tcGrp02To05AdminFreezeBlocksMutationsAndUnfreezeRestores() throws Exception {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID candidateId = UUID.randomUUID();
        UUID adminId = UUID.randomUUID();

        GroupEntity group = new GroupEntity("Trail Runners", ownerId, "Weekend marathon prep", Map.of());
        group.setId(groupId);
        group.setCreatedAt(FIXED_NOW);
        group.setUpdatedAt(FIXED_NOW);

        InviteEntity pendingInvite = new InviteEntity(
                groupId,
                ownerId,
                null,
                null,
                "freeze-tok-1",
                InviteStatus.PENDING,
                Instant.now().plusSeconds(3600)
        );
        pendingInvite.setId(UUID.randomUUID());
        pendingInvite.setCreatedAt(Instant.now().minusSeconds(60));

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(groupRepository.save(any(GroupEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        when(groupMemberRepository.countByGroupId(groupId)).thenReturn(2L);
        when(reportRepository.countByGroupIdAndStatus(groupId, ReportStatus.OPEN)).thenReturn(1L);
        when(inviteRepository.findByToken("freeze-tok-1")).thenReturn(Optional.of(pendingInvite));
        when(groupMemberRepository.existsByGroupIdAndUserId(groupId, candidateId)).thenReturn(false);

        // Unfreezing an active group returns ABORTED -> 409
        authenticate(adminId, "ADMIN");
        mockMvc.perform(patch("/api/v1/admin/groups/{groupId}/unfreeze", groupId))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.status").value(409));

        // Admin freezes group -> frozen=true and audit log saved
        mockMvc.perform(put("/api/admin/groups/{groupId}/freeze", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "reason": "Abuse investigation"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.frozen").value(true))
                .andExpect(jsonPath("$.frozenReason").value("Abuse investigation"));
        verify(auditLogRepository).save(any(AuditLogEntity.class));

        // Duplicate freeze returns ABORTED -> 409
        mockMvc.perform(patch("/api/admin/groups/{groupId}/freeze", groupId))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.status").value(409));

        // All user mutations + invite create + invite accept are blocked while frozen
        authenticate(ownerId, "USER");
        mockMvc.perform(patch("/api/groups/{groupId}", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "name": "Renamed While Frozen"
                                }
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Group is currently frozen: " + groupId));

        mockMvc.perform(post("/api/groups/{groupId}/invites", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "channel": "LINK"
                                }
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Group is currently frozen: " + groupId));

        mockMvc.perform(delete("/api/groups/{groupId}/members/{userId}", groupId, candidateId))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Group is currently frozen: " + groupId));

        mockMvc.perform(post("/api/groups/{groupId}/transfer", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "newOwnerId": "%s"
                                }
                                """.formatted(candidateId)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Group is currently frozen: " + groupId));

        authenticate(candidateId, "USER");
        mockMvc.perform(post("/api/invites/{tokenOrId}/accept", "freeze-tok-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "userAccountCreatedAt": "%s"
                                }
                                """.formatted(Instant.now().minus(Duration.ofDays(5)))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Group is currently frozen: " + groupId));

        // Admin unfreezes -> frozen=false and user PATCH succeeds again
        authenticate(adminId, "ADMIN");
        AdminGroupResponse unfrozen = adminGroupService.unfreezeGroup(groupId, adminId);
        assertThat(unfrozen.frozen()).isFalse();
        assertThat(unfrozen.frozenReason()).isNull();

        authenticate(ownerId, "USER");
        mockMvc.perform(put("/api/groups/{groupId}", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "name": "Trail Runners Restored",
                                  "description": "Active again"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.name").value("Trail Runners Restored"));
        verify(auditLogRepository, times(2)).save(any(AuditLogEntity.class));
    }

    @Test
    @DisplayName("TC-GRP-07/08/09 Lifecycle: Transfer ownership demotes original owner so they can leave, then blocks new owner leave and allows delete cleanup")
    void tcGrp07To09TransferThenOriginalOwnerLeaveAndCleanup() throws Exception {
        UUID groupId = UUID.randomUUID();
        UUID originalOwnerId = UUID.randomUUID();
        UUID newOwnerId = UUID.randomUUID();
        UUID outsiderId = UUID.randomUUID();

        GroupEntity group = new GroupEntity("Book Circle", originalOwnerId, "Monthly reads", Map.of());
        group.setId(groupId);
        group.setCreatedAt(FIXED_NOW);
        group.setUpdatedAt(FIXED_NOW);

        GroupMemberEntity originalOwnerMembership = new GroupMemberEntity(groupId, originalOwnerId, GroupRole.OWNER);
        GroupMemberEntity newOwnerMembership = new GroupMemberEntity(groupId, newOwnerId, GroupRole.MEMBER);

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(groupRepository.save(any(GroupEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        when(groupMemberRepository.save(any(GroupMemberEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, originalOwnerId))
                .thenReturn(Optional.of(originalOwnerMembership));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, newOwnerId))
                .thenReturn(Optional.of(newOwnerMembership));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, outsiderId)).thenReturn(Optional.empty());
        when(groupMemberRepository.countByGroupId(groupId)).thenReturn(2L);
        when(redisTemplate.hasKey(GroupMemberCache.cacheKey(groupId))).thenReturn(true);

        // Original owner cannot leave before transferring ownership
        authenticate(originalOwnerId, "USER");
        mockMvc.perform(post("/api/groups/{groupId}/leave", groupId))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Group owner cannot leave the group; transfer ownership first"));

        // Self-transfer -> ABORTED (409); transfer to non-member -> NOT_FOUND (404)
        mockMvc.perform(post("/api/groups/{groupId}/transfer", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "newOwnerId": "%s"
                                }
                                """.formatted(originalOwnerId)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.status").value(409));

        mockMvc.perform(post("/api/groups/{groupId}/transfer", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "newOwnerId": "%s"
                                }
                                """.formatted(outsiderId)))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.status").value(404));

        // Transfer ownership to newOwnerId -> originalOwner becomes MEMBER, newOwner becomes OWNER
        mockMvc.perform(post("/api/groups/{groupId}/transfer", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "newOwnerId": "%s"
                                }
                                """.formatted(newOwnerId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ownerId").value(newOwnerId.toString()));

        assertThat(originalOwnerMembership.getRole()).isEqualTo(GroupRole.MEMBER);
        assertThat(newOwnerMembership.getRole()).isEqualTo(GroupRole.OWNER);
        assertThat(group.getOwnerId()).isEqualTo(newOwnerId);

        // Original owner (now ADMIN) can leave; invokes Redis SREM and StopUserShares(groupId, originalOwnerId)
        mockMvc.perform(post("/api/groups/{groupId}/leave", groupId))
                .andExpect(status().isNoContent());
        verify(groupMemberRepository).delete(originalOwnerMembership);
        verify(setOperations).remove(GroupMemberCache.cacheKey(groupId), originalOwnerId.toString());
        verify(cleanupClient).stopUserShares(groupId, originalOwnerId);

        // New owner is now blocked from leaving directly
        authenticate(newOwnerId, "USER");
        mockMvc.perform(post("/api/groups/{groupId}/leave", groupId))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Group owner cannot leave the group; transfer ownership first"));

        // New owner deletes group -> invalidates member cache and triggers full cleanup
        mockMvc.perform(delete("/api/groups/{groupId}", groupId))
                .andExpect(status().isNoContent());
        verify(groupRepository).delete(group);
        verify(redisTemplate).delete(GroupMemberCache.cacheKey(groupId));
        verify(cleanupClient).cleanupDeletedGroup(groupId);
    }

    @Test
    @DisplayName("TC-GRP-06/08/09 State Transitions: Double decline, double cancel, and repeat accept fail preconditions deterministically")
    void tcGrp06To09IdempotentAndRepeatStateTransitionGuards() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID recipientId = UUID.randomUUID();
        GroupEntity group = new GroupEntity("Cycling", ownerId, "Road rides", Map.of());
        group.setId(groupId);

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(inviteRepository.save(any(InviteEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        when(groupMemberRepository.save(any(GroupMemberEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        when(rulesService.getEffectiveJoinRules(null, null))
                .thenReturn(new RulesService.GroupJoinRules(10, Duration.ofHours(24), 10));

        // 1. Decline then repeat decline / accept must both fail with FAILED_PRECONDITION
        InviteEntity toDecline = new InviteEntity(
                groupId, ownerId, recipientId, "r1@circleup.test", "tok-dec-repeat",
                InviteStatus.PENDING, Instant.now().plusSeconds(3600)
        );
        toDecline.setId(UUID.randomUUID());
        toDecline.setCreatedAt(Instant.now().minusSeconds(60));
        when(inviteRepository.findByToken("tok-dec-repeat")).thenReturn(Optional.of(toDecline));

        InviteResponse declined = inviteService.declineInvite("tok-dec-repeat", recipientId);
        assertThat(declined.status()).isEqualTo(InviteStatus.DECLINED);
        verify(groupMemberRepository, never()).save(any(GroupMemberEntity.class));

        assertThatThrownBy(() -> inviteService.declineInvite("tok-dec-repeat", recipientId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.FAILED_PRECONDITION);

        assertThatThrownBy(() -> inviteService.acceptInvite(
                "tok-dec-repeat",
                recipientId,
                Instant.now().minus(Duration.ofDays(2))
        )).isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.FAILED_PRECONDITION);

        // 2. Cancel then repeat cancel must fail with FAILED_PRECONDITION
        UUID cancelId = UUID.randomUUID();
        InviteEntity toCancel = new InviteEntity(
                groupId, ownerId, null, null, "tok-cancel-repeat",
                InviteStatus.PENDING, Instant.now().plusSeconds(3600)
        );
        toCancel.setId(cancelId);
        toCancel.setCreatedAt(Instant.now().minusSeconds(60));
        when(inviteRepository.findByIdAndGroupId(cancelId, groupId)).thenReturn(Optional.of(toCancel));

        InviteResponse cancelled = inviteService.cancelInvite(groupId, cancelId, ownerId);
        assertThat(cancelled.status()).isEqualTo(InviteStatus.REVOKED);

        assertThatThrownBy(() -> inviteService.cancelInvite(groupId, cancelId, ownerId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.FAILED_PRECONDITION);

        // 3. Accept then repeat accept of an invite for one person must fail with FAILED_PRECONDITION
        InviteEntity toAccept = new InviteEntity(
                groupId, ownerId, null, "r1@circleup.test", "tok-accept-repeat",
                InviteStatus.PENDING, Instant.now().plusSeconds(3600)
        );
        toAccept.setId(UUID.randomUUID());
        toAccept.setCreatedAt(Instant.now().minusSeconds(60));
        when(inviteRepository.findByToken("tok-accept-repeat")).thenReturn(Optional.of(toAccept));
        when(groupMemberRepository.existsByGroupIdAndUserId(groupId, recipientId)).thenReturn(false);
        when(groupMemberRepository.countByGroupId(groupId)).thenReturn(1L);
        when(groupMemberRepository.countByUserId(recipientId)).thenReturn(0L);

        InviteResponse accepted = inviteService.acceptInvite(
                "tok-accept-repeat",
                recipientId,
                Instant.now().minus(Duration.ofDays(3))
        );
        assertThat(accepted.status()).isEqualTo(InviteStatus.ACCEPTED);

        assertThatThrownBy(() -> inviteService.acceptInvite(
                "tok-accept-repeat",
                recipientId,
                Instant.now().minus(Duration.ofDays(3))
        )).isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.FAILED_PRECONDITION);
    }

    @Test
    @DisplayName("TC-GRP-02/10 Concurrency & Create: Owner GROUP_ROLE and concurrent WebSocket session registry fan-out")
    void tcGrp10ConcurrentWebSocketDispatchAndCreateGroupDefaults() throws Exception {
        // CreateGroup normalizes name whitespace, handles null description/metadata, and registers OWNER
        UUID ownerId = UUID.randomUUID();
        UUID groupId = UUID.randomUUID();
        when(groupRepository.save(any(GroupEntity.class))).thenAnswer(inv -> {
            GroupEntity saved = inv.getArgument(0);
            saved.setId(groupId);
            saved.setCreatedAt(FIXED_NOW);
            saved.setUpdatedAt(FIXED_NOW);
            return saved;
        });
        when(groupMemberRepository.save(any(GroupMemberEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        GroupResponse created = groupService.createGroup(
                new CreateGroupRequest("  Study Pod  ", null, null),
                ownerId
        );
        assertThat(created.id()).isEqualTo(groupId);
        assertThat(created.name()).isEqualTo("Study Pod");
        assertThat(created.description()).isNull();
        assertThat(created.metadata()).isEmpty();
        assertThat(created.ownerId()).isEqualTo(ownerId);
        assertThat(created.memberCount()).isEqualTo(1L);

        // Concurrent registration, dispatch, and cleanup in NotificationWebSocketSessionRegistry
        NotificationWebSocketSessionRegistry registry = new NotificationWebSocketSessionRegistry();
        UUID userId = UUID.randomUUID();
        int workers = 8;
        List<WebSocketSession> sessions = new ArrayList<>();
        List<String> capturedPayloads = Collections.synchronizedList(new ArrayList<>());

        for (int i = 0; i < workers; i++) {
            WebSocketSession session = mock(WebSocketSession.class);
            when(session.getId()).thenReturn("ws-conc-" + i);
            when(session.isOpen()).thenReturn(true);
            when(session.getAttributes()).thenReturn(new ConcurrentHashMap<>());
            org.mockito.Mockito.doAnswer(inv -> {
                capturedPayloads.add(inv.getArgument(0, TextMessage.class).getPayload());
                return null;
            }).when(session).sendMessage(any(TextMessage.class));
            registry.register(userId, session);
            sessions.add(session);
        }
        assertThat(registry.activeSessionCount(userId)).isEqualTo(workers);

        NotificationResponse notification = new NotificationResponse(
                UUID.randomUUID(),
                userId,
                groupId,
                "GROUP_CREATED",
                "Study Pod",
                "Welcome",
                Map.of(),
                false,
                FIXED_NOW
        );

        ExecutorService pool = Executors.newFixedThreadPool(workers);
        CountDownLatch ready = new CountDownLatch(workers);
        CountDownLatch start = new CountDownLatch(1);
        try {
            List<Callable<Integer>> tasks = new ArrayList<>();
            for (int i = 0; i < workers; i++) {
                tasks.add(() -> {
                    ready.countDown();
                    assertThat(start.await(5, TimeUnit.SECONDS)).isTrue();
                    return registry.sendToUser(userId, notification);
                });
            }
            List<Future<Integer>> futures = new ArrayList<>();
            for (Callable<Integer> task : tasks) {
                futures.add(pool.submit(task));
            }
            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            start.countDown();

            int totalDelivered = 0;
            for (Future<Integer> future : futures) {
                totalDelivered += future.get(5, TimeUnit.SECONDS);
            }
            assertThat(totalDelivered).isEqualTo(workers * workers);
            assertThat(capturedPayloads).hasSize(workers * workers);
        } finally {
            pool.shutdownNow();
        }

        for (WebSocketSession session : sessions) {
            registry.unregister(session);
        }
        assertThat(registry.activeSessionCount(userId)).isZero();
    }

    private static void authenticate(UUID userId, String role) {
        CurrentUser principal = new CurrentUser(userId, role, "US", null);
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(
                principal,
                null,
                List.of(new SimpleGrantedAuthority("ROLE_" + role))
        ));
    }
}
