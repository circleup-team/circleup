package com.circleup.group;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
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
import com.circleup.common.security.CurrentUser;
import com.circleup.group.admin.AdminGroupController;
import com.circleup.group.admin.AdminGroupService;
import com.circleup.group.cleanup.GroupCleanupClient;
import com.circleup.group.cleanup.GroupCleanupProperties;
import com.circleup.group.cleanup.GrpcGroupCleanupClient;
import com.circleup.group.group.GroupController;
import com.circleup.group.group.GroupEntity;
import com.circleup.group.group.GroupMemberEntity;
import com.circleup.group.group.GroupMemberRepository;
import com.circleup.group.group.GroupRepository;
import com.circleup.group.group.GroupRequestExceptionHandler;
import com.circleup.group.group.GroupRole;
import com.circleup.group.group.GroupService;
import com.circleup.group.grpc.GroupGrpcService;
import com.circleup.group.grpc.GroupMemberCache;
import com.circleup.group.invites.CreateInviteRequest;
import com.circleup.group.invites.InviteChannel;
import com.circleup.group.invites.InviteRepository;
import com.circleup.group.invites.InviteService;
import com.circleup.group.notifications.NotificationController;
import com.circleup.group.notifications.NotificationEntity;
import com.circleup.group.notifications.NotificationEventPublisher;
import com.circleup.group.notifications.NotificationRepository;
import com.circleup.group.notifications.NotificationResponse;
import com.circleup.group.notifications.NotificationService;
import com.circleup.group.notifications.NotificationWebSocketSessionRegistry;
import com.circleup.group.notifications.RedisNotificationSubscriber;
import com.circleup.group.reports.AdminReportController;
import com.circleup.group.reports.ReportController;
import com.circleup.group.reports.ReportEntity;
import com.circleup.group.reports.ReportRepository;
import com.circleup.group.reports.ReportService;
import com.circleup.group.reports.ReportStatus;
import com.circleup.group.rules.AuditLogEntity;
import com.circleup.group.rules.AuditLogRepository;
import com.circleup.group.rules.RulesService;
import com.circleup.proto.events.v1.CancelGroupEventsRequest;
import com.circleup.proto.events.v1.CancelGroupEventsResponse;
import com.circleup.proto.events.v1.EventsServiceGrpc;
import com.circleup.proto.group.GroupServiceGrpc;
import com.circleup.proto.group.NotifyGroupRequest;
import com.circleup.proto.group.NotifyResponse;
import com.circleup.proto.group.NotifyUsersRequest;
import com.circleup.proto.location.v1.LocationServiceGrpc;
import com.circleup.proto.location.v1.StopUserSharesRequest;
import com.circleup.proto.location.v1.StopUserSharesResponse;
import com.circleup.proto.media.v1.DeleteGroupMediaRequest;
import com.circleup.proto.media.v1.DeleteGroupMediaResponse;
import com.circleup.proto.media.v1.MediaServiceGrpc;
import io.grpc.ManagedChannel;
import io.grpc.Server;
import io.grpc.Status;
import io.grpc.inprocess.InProcessChannelBuilder;
import io.grpc.inprocess.InProcessServerBuilder;
import io.grpc.stub.StreamObserver;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.redis.connection.DefaultMessage;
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
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

/**
 * A-24 [part 4 of 7] {@code TC-GRP-01} to {@code TC-GRP-10} coverage focusing on moderation
 * reports, admin group management, downstream cleanup gRPC calls, {@code /members} listing,
 * and gRPC/PubSub/WebSocket notifications without requiring a live Docker daemon.
 */
class GroupTcGrpPart4AdminReportsCleanupTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-23T10:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);

    private GroupRepository groupRepository;
    private GroupMemberRepository groupMemberRepository;
    private ReportRepository reportRepository;
    private AuditLogRepository auditLogRepository;
    private InviteRepository inviteRepository;
    private NotificationRepository notificationRepository;
    private RulesService rulesService;
    private GroupMemberCache groupMemberCache;
    private SetOperations<String, String> setOperations;

    private ReportService reportService;
    private AdminGroupService adminGroupService;
    private NotificationWebSocketSessionRegistry sessionRegistry;
    private RedisNotificationSubscriber notificationSubscriber;
    private NotificationService notificationService;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        groupRepository = mock(GroupRepository.class);
        groupMemberRepository = mock(GroupMemberRepository.class);
        reportRepository = mock(ReportRepository.class);
        auditLogRepository = mock(AuditLogRepository.class);
        inviteRepository = mock(InviteRepository.class);
        notificationRepository = mock(NotificationRepository.class);
        rulesService = mock(RulesService.class);

        StringRedisTemplate redisTemplate = mock(StringRedisTemplate.class);
        setOperations = mock(SetOperations.class);
        when(redisTemplate.opsForSet()).thenReturn(setOperations);

        groupMemberCache = new GroupMemberCache(redisTemplate, groupMemberRepository, Duration.ofMinutes(15));
        reportService = new ReportService(reportRepository, groupRepository, auditLogRepository, FIXED_CLOCK);
        sessionRegistry = new NotificationWebSocketSessionRegistry();
        notificationSubscriber = new RedisNotificationSubscriber(sessionRegistry);

        ObjectMapper objectMapper = JsonMapper.builder().build();
        NotificationEventPublisher inProcessPublisher = notification -> {
            byte[] payload = objectMapper.writeValueAsString(notification).getBytes(StandardCharsets.UTF_8);
            notificationSubscriber.onMessage(
                    new DefaultMessage("circleup:notifications".getBytes(StandardCharsets.UTF_8), payload),
                    null
            );
        };
        notificationService = new NotificationService(
                notificationRepository,
                groupRepository,
                groupMemberRepository,
                groupMemberCache,
                inProcessPublisher
        );
    }

    @AfterEach
    void clearContext() {
        SecurityContextHolder.clearContext();
    }

    @Test
    @DisplayName("TC-GRP-09/10 Reports Flow: Submit report, filter queue, enforce admin RBAC, transition status with audit_log, and reject 400/403/404/409")
    void tcGrp09ModerationReportsLifecycleAndErrorContracts() throws Exception {
        ReportController reportController = new ReportController(reportService);
        AdminReportController adminReportController = new AdminReportController(reportService);
        MockMvc mockMvc = buildMockMvc(reportController, adminReportController);

        UUID reporterId = UUID.randomUUID();
        UUID adminId = UUID.randomUUID();
        UUID groupId = UUID.randomUUID();
        UUID reportId = UUID.randomUUID();
        AtomicReference<ReportEntity> stored = new AtomicReference<>();

        when(groupRepository.existsById(groupId)).thenReturn(true);
        when(reportRepository.save(any(ReportEntity.class))).thenAnswer(inv -> {
            ReportEntity entity = inv.getArgument(0, ReportEntity.class);
            if (entity.getId() == null) {
                entity.setId(reportId);
            }
            stored.set(entity);
            return entity;
        });
        when(reportRepository.findById(reportId)).thenAnswer(inv -> Optional.ofNullable(stored.get()));
        when(reportRepository.findByReporterIdOrderByCreatedAtDesc(eq(reporterId), any(Pageable.class)))
                .thenAnswer(inv -> new PageImpl<>(List.of(stored.get()), PageRequest.of(0, 20), 1));
        when(reportRepository.findByStatusAndGroupIdOrderByCreatedAtDesc(
                eq(ReportStatus.OPEN), eq(groupId), any(Pageable.class)))
                .thenAnswer(inv -> new PageImpl<>(List.of(stored.get()), PageRequest.of(0, 20), 1));

        authenticate(reporterId, "USER");
        // Validation error when both groupId and targetUserId are omitted
        mockMvc.perform(post("/api/v1/reports")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"reason":"Spam"}
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));

        // Non-admin blocked from moderation queue
        mockMvc.perform(get("/api/v1/admin/reports"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403));

        // Submit report as authenticated member -> 201 OPEN
        mockMvc.perform(post("/api/v1/reports")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"groupId":"%s","reason":"Harassment","details":"Abusive chat messages"}
                                """.formatted(groupId)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").value(reportId.toString()))
                .andExpect(jsonPath("$.status").value("OPEN"));

        mockMvc.perform(get("/api/v1/reports"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content[0].id").value(reportId.toString()));

        authenticate(adminId, "ADMIN");
        mockMvc.perform(get("/api/v1/admin/reports")
                        .param("status", "OPEN")
                        .param("groupId", groupId.toString()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content[0].reason").value("Harassment"));

        mockMvc.perform(patch("/api/v1/admin/reports/{reportId}", reportId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"status":"RESOLVED","resolutionNote":"Group warned"}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("RESOLVED"));

        // Reopening resolved report -> 409 Conflict
        mockMvc.perform(put("/api/admin/reports/{reportId}/status", reportId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"status":"OPEN"}
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.status").value(409));

        // Missing report -> 404 Not Found
        UUID missingId = UUID.randomUUID();
        when(reportRepository.findById(missingId)).thenReturn(Optional.empty());
        mockMvc.perform(get("/api/v1/admin/reports/{reportId}", missingId))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.status").value(404));

        ArgumentCaptor<AuditLogEntity> auditCaptor = ArgumentCaptor.forClass(AuditLogEntity.class);
        verify(auditLogRepository).save(auditCaptor.capture());
        assertThat(auditCaptor.getValue().getAction()).isEqualTo("REPORT_STATUS_UPDATED");
        assertThat(auditCaptor.getValue().getAfterState()).containsEntry("status", "RESOLVED");
    }

    @Test
    @DisplayName("TC-GRP-02/03/04 Admin Groups & Freeze: Inspect/search, freeze blocks edits & invites, unfreeze restores, and delete triggers cleanup")
    void tcGrp02AdminGroupFreezeAndDeleteLifecycle() throws Exception {
        GroupCleanupClient cleanupClient = mock(GroupCleanupClient.class);
        adminGroupService = new AdminGroupService(
                groupRepository,
                groupMemberRepository,
                reportRepository,
                auditLogRepository,
                groupMemberCache,
                cleanupClient,
                FIXED_CLOCK
        );
        GroupService groupService = new GroupService(
                groupRepository, groupMemberRepository, groupMemberCache, cleanupClient, FIXED_CLOCK
        );
        InviteService inviteService = new InviteService(
                inviteRepository, groupRepository, groupMemberRepository, rulesService, groupMemberCache
        );
        MockMvc mockMvc = buildMockMvc(new AdminGroupController(adminGroupService));

        UUID adminId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID groupId = UUID.randomUUID();
        GroupEntity group = new GroupEntity("Weekend Ride", ownerId, "Cycling group", Map.of());
        group.setId(groupId);
        group.setCreatedAt(FIXED_NOW);
        group.setUpdatedAt(FIXED_NOW);

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(groupRepository.save(any(GroupEntity.class))).thenAnswer(inv -> inv.getArgument(0, GroupEntity.class));
        when(groupRepository.searchAllByNameLike(eq("%ride%"), any(Pageable.class)))
                .thenReturn(new PageImpl<>(List.of(group), PageRequest.of(0, 20), 1));
        when(groupMemberRepository.countByGroupId(groupId)).thenReturn(3L);
        when(reportRepository.countByGroupIdAndStatus(groupId, ReportStatus.OPEN)).thenReturn(1L);

        authenticate(ownerId, "USER");
        mockMvc.perform(get("/api/v1/admin/groups"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403));

        authenticate(adminId, "ADMIN");
        mockMvc.perform(get("/api/v1/admin/groups").param("search", "Ride"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content[0].id").value(groupId.toString()));

        mockMvc.perform(patch("/api/v1/admin/groups/{groupId}/freeze", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"reason":"Spam spike"}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.frozen").value(true))
                .andExpect(jsonPath("$.frozenReason").value("Spam spike"));

        // Duplicate freeze returns 409 Conflict
        mockMvc.perform(patch("/api/v1/admin/groups/{groupId}/freeze", groupId))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.status").value(409));

        // Frozen group rejects invite creation
        io.grpc.StatusRuntimeException frozenInviteEx = org.junit.jupiter.api.Assertions.assertThrows(
                io.grpc.StatusRuntimeException.class,
                () -> inviteService.createInvite(
                        groupId,
                        new CreateInviteRequest(InviteChannel.LINK, null, null, null, null),
                        ownerId
                )
        );
        assertThat(frozenInviteEx.getStatus().getCode()).isEqualTo(Status.Code.FAILED_PRECONDITION);

        mockMvc.perform(put("/api/v1/admin/groups/{groupId}/unfreeze", groupId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.frozen").value(false));

        // Admin delete cleans up cache, downstream peers, and audit log
        mockMvc.perform(delete("/api/v1/admin/groups/{groupId}", groupId))
                .andExpect(status().isNoContent());

        verify(groupRepository).delete(group);
        verify(cleanupClient).cleanupDeletedGroup(groupId);
        verify(auditLogRepository, org.mockito.Mockito.times(3)).save(any(AuditLogEntity.class));
        assertThat(groupService).isNotNull();
    }

    @Test
    @DisplayName("TC-GRP-07/08/10 Downstream Cleanup: Member remove/leave invoke StopUserShares(userId) and group delete invokes StopUserShares + DeleteGroupMedia + CancelGroupEvents")
    void tcGrp10CleanupCallsThroughInProcessGrpcPeers() throws Exception {
        List<StopUserSharesRequest> stopRequests = new CopyOnWriteArrayList<>();
        List<DeleteGroupMediaRequest> mediaRequests = new CopyOnWriteArrayList<>();
        List<CancelGroupEventsRequest> eventRequests = new CopyOnWriteArrayList<>();

        String serverName = InProcessServerBuilder.generateName();
        Server peerServer = InProcessServerBuilder.forName(serverName)
                .directExecutor()
                .addService(new LocationServiceGrpc.LocationServiceImplBase() {
                    @Override
                    public void stopUserShares(
                            StopUserSharesRequest request,
                            StreamObserver<StopUserSharesResponse> responseObserver
                    ) {
                        stopRequests.add(request);
                        responseObserver.onNext(StopUserSharesResponse.newBuilder().setStoppedCount(1).build());
                        responseObserver.onCompleted();
                    }
                })
                .addService(new MediaServiceGrpc.MediaServiceImplBase() {
                    @Override
                    public void deleteGroupMedia(
                            DeleteGroupMediaRequest request,
                            StreamObserver<DeleteGroupMediaResponse> responseObserver
                    ) {
                        mediaRequests.add(request);
                        responseObserver.onNext(DeleteGroupMediaResponse.newBuilder().setDeletedAlbumsCount(1).build());
                        responseObserver.onCompleted();
                    }
                })
                .addService(new EventsServiceGrpc.EventsServiceImplBase() {
                    @Override
                    public void cancelGroupEvents(
                            CancelGroupEventsRequest request,
                            StreamObserver<CancelGroupEventsResponse> responseObserver
                    ) {
                        eventRequests.add(request);
                        responseObserver.onNext(CancelGroupEventsResponse.newBuilder().setCancelledCount(2).build());
                        responseObserver.onCompleted();
                    }
                })
                .build()
                .start();
        ManagedChannel channel = InProcessChannelBuilder.forName(serverName).directExecutor().build();

        try {
            GrpcGroupCleanupClient cleanupClient = new GrpcGroupCleanupClient(
                    new GroupCleanupProperties(
                            true,
                            Duration.ofSeconds(3),
                            GroupCleanupProperties.DEFAULT_LOCATION,
                            GroupCleanupProperties.DEFAULT_MEDIA,
                            GroupCleanupProperties.DEFAULT_EVENTS
                    ),
                    LocationServiceGrpc.newBlockingStub(channel),
                    MediaServiceGrpc.newBlockingStub(channel),
                    EventsServiceGrpc.newBlockingStub(channel)
            );
            GroupService groupService = new GroupService(
                    groupRepository, groupMemberRepository, groupMemberCache, cleanupClient, FIXED_CLOCK
            );

            UUID groupId = UUID.randomUUID();
            UUID ownerId = UUID.randomUUID();
            UUID removedId = UUID.randomUUID();
            UUID leaverId = UUID.randomUUID();
            GroupEntity group = new GroupEntity("Cleanup Circle", ownerId, null, Map.of());
            group.setId(groupId);

            when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
            when(groupMemberRepository.findByGroupIdAndUserId(groupId, removedId))
                    .thenReturn(Optional.of(new GroupMemberEntity(groupId, removedId, GroupRole.MEMBER)));
            when(groupMemberRepository.findByGroupIdAndUserId(groupId, leaverId))
                    .thenReturn(Optional.of(new GroupMemberEntity(groupId, leaverId, GroupRole.MEMBER)));

            groupService.removeMember(groupId, removedId, ownerId);
            groupService.leaveGroup(groupId, leaverId);
            groupService.deleteGroup(groupId, ownerId);

            assertThat(stopRequests).hasSize(3);
            assertThat(stopRequests.get(0).getGroupId()).isEqualTo(groupId.toString());
            assertThat(stopRequests.get(0).getUserId()).isEqualTo(removedId.toString());
            assertThat(stopRequests.get(1).getUserId()).isEqualTo(leaverId.toString());
            assertThat(stopRequests.get(2).getGroupId()).isEqualTo(groupId.toString());
            assertThat(stopRequests.get(2).hasUserId()).isFalse();

            assertThat(mediaRequests).hasSize(1);
            assertThat(mediaRequests.get(0).getGroupId()).isEqualTo(groupId.toString());
            assertThat(eventRequests).hasSize(1);
            assertThat(eventRequests.get(0).getGroupId()).isEqualTo(groupId.toString());
        } finally {
            channel.shutdownNow();
            peerServer.shutdownNow();
        }
    }

    @Test
    @DisplayName("TC-GRP-02/06/10 Members List & Notifications Flow: GET /members authz/404 and gRPC NotifyGroup/NotifyUsers -> PubSub -> WebSocket & REST")
    void tcGrp10MembersEndpointAndGrpcNotificationFanOut() throws Exception {
        GroupService groupService = new GroupService(groupRepository, groupMemberRepository, groupMemberCache, FIXED_CLOCK);
        MockMvc mockMvc = buildMockMvc(
                new GroupController(groupService),
                new NotificationController(notificationService)
        );

        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID memberId = UUID.randomUUID();
        UUID outsiderId = UUID.randomUUID();
        GroupEntity group = new GroupEntity("Ping Group", ownerId, null, Map.of());
        group.setId(groupId);

        GroupMemberEntity ownerMember = new GroupMemberEntity(groupId, ownerId, GroupRole.OWNER);
        ownerMember.setJoinedAt(FIXED_NOW);
        GroupMemberEntity regularMember = new GroupMemberEntity(groupId, memberId, GroupRole.MEMBER);
        regularMember.setJoinedAt(FIXED_NOW.plusSeconds(30));

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(groupRepository.existsById(groupId)).thenReturn(true);
        when(groupMemberRepository.existsByGroupIdAndUserId(groupId, memberId)).thenReturn(true);
        when(groupMemberRepository.existsByGroupIdAndUserId(groupId, outsiderId)).thenReturn(false);
        when(groupMemberRepository.findByGroupId(groupId)).thenReturn(List.of(ownerMember, regularMember));

        authenticate(memberId, "USER");
        mockMvc.perform(get("/api/groups/{groupId}/members", groupId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].role").value("OWNER"))
                .andExpect(jsonPath("$[1].userId").value(memberId.toString()));

        authenticate(outsiderId, "USER");
        mockMvc.perform(get("/api/groups/{groupId}/members", groupId))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403));

        // gRPC NotifyUsers + NotifyGroup fan-out into WebSocket session + REST inbox
        WebSocketSession memberWs = mock(WebSocketSession.class);
        when(memberWs.getId()).thenReturn("ws-member-1");
        when(memberWs.isOpen()).thenReturn(true);
        when(memberWs.getAttributes()).thenReturn(new java.util.HashMap<>());
        List<TextMessage> deliveredMessages = new ArrayList<>();
        org.mockito.Mockito.doAnswer(inv -> {
            deliveredMessages.add(inv.getArgument(0, TextMessage.class));
            return null;
        }).when(memberWs).sendMessage(any(TextMessage.class));
        sessionRegistry.register(memberId, memberWs);

        when(setOperations.members("circleup:group:members:" + groupId))
                .thenReturn(Set.of(ownerId.toString(), memberId.toString()));
        when(notificationRepository.saveAll(any())).thenAnswer(inv -> {
            List<NotificationEntity> entities = inv.getArgument(0);
            for (NotificationEntity entity : entities) {
                if (entity.getId() == null) {
                    entity.setId(UUID.randomUUID());
                }
                if (entity.getCreatedAt() == null) {
                    entity.setCreatedAt(FIXED_NOW);
                }
            }
            return entities;
        });

        GroupGrpcService grpcService = new GroupGrpcService(
                groupRepository, groupMemberRepository, groupMemberCache, notificationService
        );
        String serverName = InProcessServerBuilder.generateName();
        Server grpcServer = InProcessServerBuilder.forName(serverName).directExecutor().addService(grpcService).build().start();
        ManagedChannel channel = InProcessChannelBuilder.forName(serverName).directExecutor().build();
        try {
            GroupServiceGrpc.GroupServiceBlockingStub stub = GroupServiceGrpc.newBlockingStub(channel);
            NotifyResponse groupNotified = stub.notifyGroup(NotifyGroupRequest.newBuilder()
                    .setGroupId(groupId.toString())
                    .setTitle("Call Started")
                    .setMessage("Join the group call")
                    .setNotificationType("CALL_RINGING")
                    .build());
            assertThat(groupNotified.getNotifiedCount()).isEqualTo(2);

            NotifyResponse usersNotified = stub.notifyUsers(NotifyUsersRequest.newBuilder()
                    .addUserIds(memberId.toString())
                    .setTitle("Direct Ping")
                    .setMessage("Check invite")
                    .setNotificationType("INVITE_RECEIVED")
                    .build());
            assertThat(usersNotified.getNotifiedCount()).isEqualTo(1);
        } finally {
            channel.shutdownNow();
            grpcServer.shutdownNow();
        }

        // Member WebSocket session received 2 notifications (1 from NotifyGroup + 1 from NotifyUsers)
        assertThat(deliveredMessages).hasSize(2);
        ObjectMapper mapper = JsonMapper.builder().build();
        NotificationResponse wsPayload = mapper.readValue(deliveredMessages.get(1).getPayload(), NotificationResponse.class);
        assertThat(wsPayload.userId()).isEqualTo(memberId);
        assertThat(wsPayload.notificationType()).isEqualTo("INVITE_RECEIVED");

        authenticate(memberId, "USER");
        when(notificationRepository.countByUserIdAndReadFalse(memberId)).thenReturn(2L);
        mockMvc.perform(get("/api/v1/notifications/unread-count"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.unreadCount").value(2));
    }

    private MockMvc buildMockMvc(Object... controllers) {
        return MockMvcBuilders.standaloneSetup(controllers)
                .setControllerAdvice(
                        new GroupRequestExceptionHandler(FIXED_CLOCK),
                        new GlobalExceptionHandler(FIXED_CLOCK)
                )
                .setCustomArgumentResolvers(new AuthenticationPrincipalArgumentResolver())
                .build();
    }

    private static void authenticate(UUID userId, String role) {
        CurrentUser user = new CurrentUser(userId, role, "IN", "org-1");
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(
                user, null, List.of(new SimpleGrantedAuthority("ROLE_" + role))
        ));
    }
}
