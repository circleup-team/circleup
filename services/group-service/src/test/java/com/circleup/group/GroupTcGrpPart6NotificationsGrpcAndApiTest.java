package com.circleup.group;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.common.error.GlobalExceptionHandler;
import com.circleup.common.security.CurrentUser;
import com.circleup.group.group.GroupController;
import com.circleup.group.group.GroupMemberEntity;
import com.circleup.group.group.GroupMemberRepository;
import com.circleup.group.group.GroupRepository;
import com.circleup.group.group.GroupRequestExceptionHandler;
import com.circleup.group.group.GroupRole;
import com.circleup.group.group.GroupService;
import com.circleup.group.grpc.GroupGrpcService;
import com.circleup.group.grpc.GroupMemberCache;
import com.circleup.group.notifications.NotificationController;
import com.circleup.group.notifications.NotificationEntity;
import com.circleup.group.notifications.NotificationRepository;
import com.circleup.group.notifications.NotificationResponse;
import com.circleup.group.notifications.NotificationService;
import com.circleup.group.notifications.NotificationWebSocketHandler;
import com.circleup.group.notifications.NotificationWebSocketSessionRegistry;
import com.circleup.group.notifications.RedisNotificationPublisher;
import com.circleup.group.notifications.RedisNotificationSubscriber;
import com.circleup.group.rules.AdminRulesController;
import com.circleup.group.rules.RulesService;
import com.circleup.proto.group.GroupServiceGrpc;
import com.circleup.proto.group.NotifyGroupRequest;
import com.circleup.proto.group.NotifyResponse;
import com.circleup.proto.group.NotifyUsersRequest;
import io.grpc.ManagedChannel;
import io.grpc.Server;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.inprocess.InProcessChannelBuilder;
import io.grpc.inprocess.InProcessServerBuilder;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.dao.DataRetrievalFailureException;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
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
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;

/**
 * A-24 [part 6 of 7] {@code TC-GRP-01} to {@code TC-GRP-10} coverage focusing on
 * {@code NotifyUsers} / {@code NotifyGroup} gRPC edge cases, notification read/unread REST API
 * validation, Redis pub/sub JSON serialization and WebSocket multi-session fan-out, and structured
 * {@code ApiError} handling for malformed or unauthorized requests.
 */
class GroupTcGrpPart6NotificationsGrpcAndApiTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-23T06:30:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);

    private NotificationRepository notificationRepository;
    private GroupRepository groupRepository;
    private GroupMemberRepository groupMemberRepository;
    private StringRedisTemplate redisTemplate;
    private SetOperations<String, String> setOperations;
    private GroupMemberCache groupMemberCache;

    private NotificationWebSocketSessionRegistry sessionRegistry;
    private NotificationWebSocketHandler webSocketHandler;
    private RedisNotificationPublisher publisher;
    private RedisNotificationSubscriber subscriber;
    private NotificationService notificationService;

    private GroupService groupService;
    private RulesService rulesService;
    private MockMvc mockMvc;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        notificationRepository = mock(NotificationRepository.class);
        groupRepository = mock(GroupRepository.class);
        groupMemberRepository = mock(GroupMemberRepository.class);
        redisTemplate = mock(StringRedisTemplate.class);
        setOperations = mock(SetOperations.class);
        when(redisTemplate.opsForSet()).thenReturn(setOperations);

        groupMemberCache = new GroupMemberCache(redisTemplate, groupMemberRepository);
        sessionRegistry = new NotificationWebSocketSessionRegistry();
        webSocketHandler = new NotificationWebSocketHandler(sessionRegistry);
        publisher = new RedisNotificationPublisher(redisTemplate, RedisNotificationPublisher.DEFAULT_CHANNEL);
        subscriber = new RedisNotificationSubscriber(sessionRegistry);
        notificationService = new NotificationService(
                notificationRepository,
                groupRepository,
                groupMemberRepository,
                groupMemberCache,
                publisher
        );

        groupService = mock(GroupService.class);
        rulesService = mock(RulesService.class);

        mockMvc = MockMvcBuilders.standaloneSetup(
                        new NotificationController(notificationService),
                        new GroupController(groupService),
                        new AdminRulesController(rulesService)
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
    @DisplayName("TC-GRP-10 gRPC Edge: NotifyUsers & NotifyGroup validate targets, exclude-all zero count, DB fallback, UNIMPLEMENTED, and INTERNAL")
    void tcGrp10NotifyGrpcEdgeCasesAndDownstreamErrors() throws Exception {
        UUID groupId = UUID.randomUUID();
        UUID memberA = UUID.randomUUID();
        UUID memberB = UUID.randomUUID();

        when(notificationRepository.saveAll(anyList())).thenAnswer(inv -> {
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

        // Verify gRPC returns UNIMPLEMENTED when NotificationService is absent
        GroupGrpcService noNotifGrpc = new GroupGrpcService(groupRepository, groupMemberRepository, groupMemberCache);
        String disabledServerName = InProcessServerBuilder.generateName();
        Server disabledServer = InProcessServerBuilder.forName(disabledServerName)
                .directExecutor()
                .addService(noNotifGrpc)
                .build()
                .start();
        ManagedChannel disabledChannel = InProcessChannelBuilder.forName(disabledServerName)
                .directExecutor()
                .build();
        try {
            GroupServiceGrpc.GroupServiceBlockingStub disabledStub =
                    GroupServiceGrpc.newBlockingStub(disabledChannel);
            assertThatThrownBy(() -> disabledStub.notifyUsers(NotifyUsersRequest.newBuilder()
                    .addUserIds(memberA.toString())
                    .setTitle("Ping")
                    .setMessage("Hello")
                    .setNotificationType("TEST")
                    .build()))
                    .isInstanceOf(StatusRuntimeException.class)
                    .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                    .isEqualTo(Status.Code.UNIMPLEMENTED);
        } finally {
            disabledChannel.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
            disabledServer.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
        }

        GroupGrpcService grpcService = new GroupGrpcService(
                groupRepository,
                groupMemberRepository,
                groupMemberCache,
                notificationService
        );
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

            // Empty user_ids or invalid UUIDs -> INVALID_ARGUMENT
            assertThatThrownBy(() -> stub.notifyUsers(NotifyUsersRequest.newBuilder()
                    .setTitle("Call")
                    .setMessage("Ring")
                    .setNotificationType("CALL_STARTED")
                    .build()))
                    .isInstanceOf(StatusRuntimeException.class)
                    .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                    .isEqualTo(Status.Code.INVALID_ARGUMENT);

            assertThatThrownBy(() -> stub.notifyUsers(NotifyUsersRequest.newBuilder()
                    .addUserIds("not-a-uuid")
                    .setTitle("Call")
                    .setMessage("Ring")
                    .setNotificationType("CALL_STARTED")
                    .build()))
                    .isInstanceOf(StatusRuntimeException.class)
                    .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                    .isEqualTo(Status.Code.INVALID_ARGUMENT);

            // Overlong title (> 255) or blank message -> INVALID_ARGUMENT
            assertThatThrownBy(() -> stub.notifyUsers(NotifyUsersRequest.newBuilder()
                    .addUserIds(memberA.toString())
                    .setTitle("x".repeat(256))
                    .setMessage("Ring")
                    .setNotificationType("CALL_STARTED")
                    .build()))
                    .isInstanceOf(StatusRuntimeException.class)
                    .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                    .isEqualTo(Status.Code.INVALID_ARGUMENT);

            assertThatThrownBy(() -> stub.notifyGroup(NotifyGroupRequest.newBuilder()
                    .setGroupId(groupId.toString())
                    .addExcludeUserIds("bad-exclude-uuid")
                    .setTitle("Call")
                    .setMessage("Ring")
                    .setNotificationType("CALL_STARTED")
                    .build()))
                    .isInstanceOf(StatusRuntimeException.class)
                    .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                    .isEqualTo(Status.Code.INVALID_ARGUMENT);

            // Excluding every member in the group succeeds with notifiedCount=0 and writes nothing
            when(groupRepository.existsById(groupId)).thenReturn(true);
            when(setOperations.members(GroupMemberCache.cacheKey(groupId)))
                    .thenReturn(Set.of(memberA.toString(), memberB.toString()));

            NotifyResponse allExcluded = stub.notifyGroup(NotifyGroupRequest.newBuilder()
                    .setGroupId(groupId.toString())
                    .addExcludeUserIds(memberA.toString())
                    .addExcludeUserIds(memberB.toString())
                    .setTitle("Silence")
                    .setMessage("Everyone excluded")
                    .setNotificationType("GROUP_NOTICE")
                    .build());
            assertThat(allExcluded.getSuccess()).isTrue();
            assertThat(allExcluded.getNotifiedCount()).isZero();
            verify(notificationRepository, never()).saveAll(anyList());

            // Cache-less NotificationService falls back to DB member lookup cleanly
            NotificationService dbFallbackService = new NotificationService(
                    notificationRepository,
                    groupRepository,
                    groupMemberRepository,
                    null,
                    publisher
            );
            GroupGrpcService dbFallbackGrpc = new GroupGrpcService(
                    groupRepository,
                    groupMemberRepository,
                    groupMemberCache,
                    dbFallbackService
            );
            String fallbackServerName = InProcessServerBuilder.generateName();
            Server fallbackServer = InProcessServerBuilder.forName(fallbackServerName)
                    .directExecutor()
                    .addService(dbFallbackGrpc)
                    .build()
                    .start();
            ManagedChannel fallbackChannel = InProcessChannelBuilder.forName(fallbackServerName)
                    .directExecutor()
                    .build();
            try {
                when(groupMemberRepository.findByGroupId(groupId)).thenReturn(List.of(
                        new GroupMemberEntity(groupId, memberA, GroupRole.OWNER),
                        new GroupMemberEntity(groupId, memberB, GroupRole.MEMBER)
                ));
                NotifyResponse sent = GroupServiceGrpc.newBlockingStub(fallbackChannel)
                        .notifyGroup(NotifyGroupRequest.newBuilder()
                                .setGroupId(groupId.toString())
                                .addExcludeUserIds(memberA.toString())
                                .setTitle("Expense Added")
                                .setMessage("Taxi $20")
                                .setNotificationType("EXPENSE_ADDED")
                                .putData("", "ignored-blank-key")
                                .putData("expenseId", "exp-99")
                                .build());
                assertThat(sent.getSuccess()).isTrue();
                assertThat(sent.getNotifiedCount()).isEqualTo(1);
            } finally {
                fallbackChannel.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
                fallbackServer.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
            }

            // Downstream persistence failure maps to sanitized INTERNAL without leaking internal message
            doThrow(new DataRetrievalFailureException("JDBC password leak sqlState=28P01"))
                    .when(notificationRepository)
                    .saveAll(anyList());
            assertThatThrownBy(() -> stub.notifyUsers(NotifyUsersRequest.newBuilder()
                    .addUserIds(memberA.toString())
                    .setTitle("Alert")
                    .setMessage("Body")
                    .setNotificationType("ALERT")
                    .build()))
                    .isInstanceOf(StatusRuntimeException.class)
                    .satisfies(ex -> {
                        StatusRuntimeException sre = (StatusRuntimeException) ex;
                        assertThat(sre.getStatus().getCode()).isEqualTo(Status.Code.INTERNAL);
                        assertThat(sre.getStatus().getDescription()).isEqualTo("Internal group service error");
                        assertThat(sre.getStatus().getDescription()).doesNotContain("JDBC");
                    });
        } finally {
            channel.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
            server.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
        }
    }

    @Test
    @DisplayName("TC-GRP-10 REST & ApiError: Notification read/unread idempotency, pagination bounds, 401/400/404, and 500 sanitization")
    void tcGrp10NotificationRestValidationAndStructuredApiErrors() throws Exception {
        UUID userId = UUID.randomUUID();
        UUID readNotifId = UUID.randomUUID();
        UUID unreadNotifId = UUID.randomUUID();
        UUID foreignOrMissingId = UUID.randomUUID();

        // Unauthenticated requests -> 401 ApiError
        mockMvc.perform(get("/api/notifications"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.status").value(401))
                .andExpect(jsonPath("$.path").value("/api/notifications"));

        mockMvc.perform(post("/api/v1/notifications/read-all"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.status").value(401));

        authenticate(userId, "USER");

        // Pagination bounds and type mismatches -> 400 ApiError
        mockMvc.perform(get("/api/notifications").param("page", "-1").param("size", "20"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.message").value("page must be greater than or equal to 0"));

        mockMvc.perform(get("/api/v1/notifications").param("size", "0"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));

        mockMvc.perform(get("/api/notifications").param("unreadOnly", "not-a-boolean"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.message").value("Invalid value for parameter 'unreadOnly'"));

        // Malformed JSON and missing request parameter -> GroupRequestExceptionHandler 400 ApiError
        mockMvc.perform(post("/api/groups")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{broken-json"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.message").value("Malformed JSON request body"));

        mockMvc.perform(get("/api/admin/rules"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.message").value("Missing required parameter 'scope'"));

        // Already-read notification returns read=true without redundant save() write
        NotificationEntity alreadyRead = new NotificationEntity(
                userId, null, "INFO", "Already seen", "Done", Map.of()
        );
        alreadyRead.setId(readNotifId);
        alreadyRead.setRead(true);
        alreadyRead.setCreatedAt(FIXED_NOW);
        when(notificationRepository.findByIdAndUserId(readNotifId, userId)).thenReturn(Optional.of(alreadyRead));

        mockMvc.perform(patch("/api/v1/notifications/{notificationId}/read", readNotifId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(readNotifId.toString()))
                .andExpect(jsonPath("$.read").value(true));
        verify(notificationRepository, never()).save(any(NotificationEntity.class));

        // Unread notification transitions to read=true and persists
        NotificationEntity unread = new NotificationEntity(
                userId, UUID.randomUUID(), "CALL_STARTED", "Call", "Join now", Map.of("callId", "c-1")
        );
        unread.setId(unreadNotifId);
        unread.setRead(false);
        unread.setCreatedAt(FIXED_NOW);
        when(notificationRepository.findByIdAndUserId(unreadNotifId, userId)).thenReturn(Optional.of(unread));
        when(notificationRepository.save(any(NotificationEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        mockMvc.perform(post("/api/notifications/{notificationId}/read", unreadNotifId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.read").value(true))
                .andExpect(jsonPath("$.data.callId").value("c-1"));
        verify(notificationRepository).save(unread);

        // Missing or foreign notification -> 404 ApiError
        when(notificationRepository.findByIdAndUserId(foreignOrMissingId, userId)).thenReturn(Optional.empty());
        mockMvc.perform(post("/api/notifications/{notificationId}/read", foreignOrMissingId))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.status").value(404));

        // Unread-only filter & unread-count
        when(notificationRepository.findByUserIdAndReadFalseOrderByCreatedAtDesc(userId, PageRequest.of(0, 10)))
                .thenReturn(new PageImpl<>(List.of(unread), PageRequest.of(0, 10), 1));
        when(notificationRepository.countByUserIdAndReadFalse(userId)).thenReturn(1L);
        when(notificationRepository.markAllAsReadByUserId(userId)).thenReturn(3);

        mockMvc.perform(get("/api/notifications")
                        .param("page", "0")
                        .param("size", "10")
                        .param("unreadOnly", "true"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalElements").value(1));

        mockMvc.perform(get("/api/v1/notifications/unread-count"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.unreadCount").value(1));

        mockMvc.perform(post("/api/notifications/read-all"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.updatedCount").value(3));

        // Unhandled exception returns sanitized 500 ApiError without internal leak
        when(groupService.getGroup(any(UUID.class)))
                .thenThrow(new IllegalStateException("Secret internal DB topology string"));
        mockMvc.perform(get("/api/groups/{groupId}", UUID.randomUUID()))
                .andExpect(status().isInternalServerError())
                .andExpect(jsonPath("$.status").value(500))
                .andExpect(jsonPath("$.message", not(containsString("Secret internal DB"))));
    }

    @Test
    @DisplayName("TC-GRP-10 PubSub & WebSocket: Serialization round-trip, multi-session fan-out, closed/failing session cleanup, and principal auth")
    void tcGrp10WebSocketMultiSessionFanOutAndPayloadSerialization() throws Exception {
        UUID userA = UUID.randomUUID();
        UUID userB = UUID.randomUUID();
        UUID groupId = UUID.randomUUID();
        UUID notificationId = UUID.randomUUID();

        // Session 1 registered via CurrentUser Authentication principal; Session 2 via attribute
        WebSocketSession openPrincipalSession = mock(WebSocketSession.class);
        when(openPrincipalSession.getId()).thenReturn("ws-open-1");
        when(openPrincipalSession.isOpen()).thenReturn(true);
        when(openPrincipalSession.getAttributes()).thenReturn(new ConcurrentHashMap<>());
        when(openPrincipalSession.getPrincipal()).thenReturn(new UsernamePasswordAuthenticationToken(
                new CurrentUser(userA, "USER", "US", null),
                null
        ));

        WebSocketSession closedSession = mock(WebSocketSession.class);
        when(closedSession.getId()).thenReturn("ws-closed");
        when(closedSession.isOpen()).thenReturn(false);
        when(closedSession.getAttributes()).thenReturn(new ConcurrentHashMap<>(
                Map.of(NotificationWebSocketSessionRegistry.USER_ID_ATTRIBUTE, userA)
        ));

        WebSocketSession failingSession = mock(WebSocketSession.class);
        when(failingSession.getId()).thenReturn("ws-failing");
        when(failingSession.isOpen()).thenReturn(true);
        when(failingSession.getAttributes()).thenReturn(new ConcurrentHashMap<>(
                Map.of(NotificationWebSocketSessionRegistry.USER_ID_ATTRIBUTE, userA)
        ));
        doThrow(new IOException("Broken pipe")).when(failingSession).sendMessage(any(TextMessage.class));

        WebSocketSession otherUserSession = mock(WebSocketSession.class);
        when(otherUserSession.getId()).thenReturn("ws-other-user");
        when(otherUserSession.isOpen()).thenReturn(true);
        when(otherUserSession.getAttributes()).thenReturn(new ConcurrentHashMap<>(
                Map.of(NotificationWebSocketSessionRegistry.USER_ID_ATTRIBUTE, userB)
        ));

        WebSocketSession unauthSession = mock(WebSocketSession.class);
        when(unauthSession.getId()).thenReturn("ws-unauth");
        when(unauthSession.isOpen()).thenReturn(true);
        when(unauthSession.getAttributes()).thenReturn(new ConcurrentHashMap<>());
        when(unauthSession.getPrincipal()).thenReturn(null);

        webSocketHandler.afterConnectionEstablished(unauthSession);
        verify(unauthSession).close(any(CloseStatus.class));

        webSocketHandler.afterConnectionEstablished(openPrincipalSession);
        webSocketHandler.afterConnectionEstablished(closedSession);
        webSocketHandler.afterConnectionEstablished(failingSession);
        webSocketHandler.afterConnectionEstablished(otherUserSession);
        assertThat(sessionRegistry.activeSessionCount(userA)).isEqualTo(3);

        NotificationResponse payload = new NotificationResponse(
                notificationId,
                userA,
                groupId,
                "GROUP_INVITE",
                "Trail Invite",
                "You were invited to Trail Blazers",
                Map.of("groupId", groupId.toString(), "channel", "LINK"),
                false,
                FIXED_NOW
        );

        doAnswer(inv -> {
            String json = inv.getArgument(1);
            subscriber.onMessage(
                    new DefaultMessage(
                            RedisNotificationPublisher.DEFAULT_CHANNEL.getBytes(StandardCharsets.UTF_8),
                            json.getBytes(StandardCharsets.UTF_8)
                    ),
                    null
            );
            return null;
        }).when(redisTemplate).convertAndSend(eq(RedisNotificationPublisher.DEFAULT_CHANNEL), any(String.class));

        publisher.publish(payload);

        ArgumentCaptor<TextMessage> sentCaptor = ArgumentCaptor.forClass(TextMessage.class);
        verify(openPrincipalSession).sendMessage(sentCaptor.capture());
        verify(otherUserSession, never()).sendMessage(any());

        String wireJson = sentCaptor.getValue().getPayload();
        assertThat(wireJson)
                .contains("\"id\":\"" + notificationId + "\"")
                .contains("\"userId\":\"" + userA + "\"")
                .contains("\"groupId\":\"" + groupId + "\"")
                .contains("\"notificationType\":\"GROUP_INVITE\"")
                .contains("\"title\":\"Trail Invite\"")
                .contains("\"message\":\"You were invited to Trail Blazers\"")
                .contains("\"read\":false")
                .contains("\"createdAt\":\"" + FIXED_NOW + "\"");

        // Both closedSession and failingSession were pruned during dispatch, leaving only openPrincipalSession
        assertThat(sessionRegistry.activeSessionCount(userA)).isEqualTo(1);

        // Null/empty/missing-userId pubsub frames are safely ignored without closing openPrincipalSession
        subscriber.onMessage(null, null);
        subscriber.onMessage(new DefaultMessage(new byte[0], new byte[0]), null);
        subscriber.onMessage(
                new DefaultMessage(new byte[0], "{\"title\":\"missing userId\"}".getBytes(StandardCharsets.UTF_8)),
                null
        );
        verifyNoInteractions(notificationRepository);

        // Transport error unregisters and closes open session with SERVER_ERROR
        webSocketHandler.handleTransportError(openPrincipalSession, new RuntimeException("socket reset"));
        verify(openPrincipalSession).close(CloseStatus.SERVER_ERROR);
        assertThat(sessionRegistry.activeSessionCount(userA)).isZero();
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
