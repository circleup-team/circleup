package com.circleup.call.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.circleup.call.autoend.CallAutoEndService;
import com.circleup.call.calls.ActiveCallDto;
import com.circleup.call.calls.CallDto;
import com.circleup.call.calls.CallEndReason;
import com.circleup.call.calls.CallHistoryItemDto;
import com.circleup.call.calls.CallHistoryStore;
import com.circleup.call.calls.CallLifecycleService;
import com.circleup.call.calls.CallOutcome;
import com.circleup.call.calls.CallScope;
import com.circleup.call.calls.CallService;
import com.circleup.call.calls.CallStatus;
import com.circleup.call.calls.CallType;
import com.circleup.call.calls.StartCallCommand;
import com.circleup.call.exception.CallException;
import com.circleup.call.grpc.client.GroupServiceClient;
import com.circleup.call.livekit.LiveKitTokenSigner;
import com.circleup.call.rules.CallRuleService;
import com.circleup.call.rules.UpdateCallRulesRequest;
import com.circleup.common.security.CurrentUser;
import com.circleup.proto.group.CanDirectCallRequest;
import com.circleup.proto.group.DirectContactResponse;
import com.circleup.proto.group.GroupServiceGrpc;
import com.circleup.proto.group.IsBlockedRequest;
import com.circleup.proto.group.IsBlockedResponse;
import com.circleup.proto.group.IsMemberRequest;
import com.circleup.proto.group.IsMemberResponse;
import com.circleup.proto.group.NotifyGroupRequest;
import com.circleup.proto.group.NotifyResponse;
import com.circleup.proto.group.NotifyUsersRequest;
import io.grpc.Server;
import io.grpc.inprocess.InProcessChannelBuilder;
import io.grpc.inprocess.InProcessServerBuilder;
import io.grpc.stub.StreamObserver;
import java.io.IOException;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.web.client.RestClient;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.MountableFile;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.NONE,
        properties = {
                "circleup.call.group-service.enabled=false",
                "circleup.grpc.enabled=false",
                "circleup.call.auto-end.enabled=false",
                "circleup.call.auto-end.ring-timeout=PT1M"
        })
@Testcontainers(disabledWithoutDocker = true)
class DirectCallIntegrationTest {

    private static final String LIVEKIT_SECRET = "circleup-integration-test-secret-000000";
    private static final String GROUP_SERVER_NAME = "call-it-direct-groups";
    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID CALLER_ID = UUID.randomUUID();
    private static final UUID CALLEE_ID = UUID.randomUUID();
    private static final UUID OUTSIDER_ID = UUID.randomUUID();
    private static final UUID CONV_ID = UUID.randomUUID();
    private static final CurrentUser CALLER = new CurrentUser(CALLER_ID, "USER", "IN-KL", "org-1");
    private static final CurrentUser CALLEE = new CurrentUser(CALLEE_ID, "USER", "IN-KL", "org-1");
    private static final CurrentUser OUTSIDER = new CurrentUser(OUTSIDER_ID, "USER", "IN-KL", "org-1");

    @Container
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:16-alpine");

    @Container
    static final GenericContainer<?> REDIS = new GenericContainer<>("redis:7-alpine").withExposedPorts(6379);

    @Container
    static final GenericContainer<?> LIVEKIT = new GenericContainer<>("livekit/livekit-server:v1.14.1")
            .withCopyFileToContainer(
                    MountableFile.forHostPath("../../infra/livekit/livekit.yaml"), "/etc/livekit/livekit.yaml")
            .withCommand("--config=/etc/livekit/livekit.yaml", "--node-ip=127.0.0.1")
            .withEnv("LIVEKIT_KEYS", "devkey: " + LIVEKIT_SECRET)
            .withExposedPorts(7880)
            .waitingFor(Wait.forHttp("/").forPort(7880).withStartupTimeout(Duration.ofMinutes(1)));

    static final FakeGroupService GROUPS = new FakeGroupService();
    static final Server GROUP_SERVER = startGroupServer();

    @DynamicPropertySource
    static void containerProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.data.redis.host", REDIS::getHost);
        registry.add("spring.data.redis.port", () -> REDIS.getMappedPort(6379));
        registry.add("circleup.call.livekit.api-url",
                () -> "http://" + LIVEKIT.getHost() + ":" + LIVEKIT.getMappedPort(7880));
        registry.add("circleup.call.livekit.api-key", () -> "devkey");
        registry.add("circleup.call.livekit.api-secret", () -> LIVEKIT_SECRET);
    }

    @TestConfiguration
    static class FakeGroupServiceConfig {
        @Bean
        GroupServiceClient groupServiceClient() {
            return new GroupServiceClient(
                    GroupServiceGrpc.newBlockingStub(InProcessChannelBuilder.forName(GROUP_SERVER_NAME).build()),
                    Duration.ofSeconds(2));
        }
    }

    @Autowired
    private CallService callService;
    @Autowired
    private CallLifecycleService lifecycle;
    @Autowired
    private CallAutoEndService autoEnd;
    @Autowired
    private CallRuleService ruleService;
    @Autowired
    private CallHistoryStore historyStore;
    @Autowired
    private LiveKitTokenSigner signer;
    @Autowired
    private JdbcTemplate jdbc;
    @Autowired
    private StringRedisTemplate redis;
    @Autowired
    private JsonMapper jsonMapper;

    @AfterAll
    static void stopGroupServer() {
        GROUP_SERVER.shutdownNow();
    }

    @BeforeEach
    void reset() {
        jdbc.update("DELETE FROM calls");
        jdbc.update("DELETE FROM audit_log");
        jdbc.update("DELETE FROM rules WHERE scope <> 'GLOBAL'");
        jdbc.update("UPDATE rules SET calls_enabled = TRUE, max_participants = 8, max_duration_minutes = 60, "
                + "video_allowed = TRUE, direct_calls_enabled = TRUE, updated_by = NULL");
        redis.execute((RedisCallback<Void>) connection -> {
            connection.serverCommands().flushDb();
            return null;
        });
        GROUPS.reset();
        GROUPS.sharedMembers.add(CALLER_ID);
        GROUPS.sharedMembers.add(CALLEE_ID);
    }

    @Test
    void startsDirectCallCreatesMaxTwoRoomRingsOnlyCalleeAndRecordsMissedHistory() {
        CallDto call = callService.startDirectCall(CALLER, CALLEE_ID, CallType.VIDEO, CONV_ID);

        assertThat(call.callScope()).isEqualTo(CallScope.DIRECT);
        assertThat(call.groupId()).isNull();
        assertThat(call.targetUserId()).isEqualTo(CALLEE_ID);
        assertThat(call.conversationId()).isEqualTo(CONV_ID);
        assertThat(call.status()).isEqualTo(CallStatus.RINGING);

        Map<String, Object> row = jdbc.queryForMap("SELECT * FROM calls WHERE id = ?", call.callId());
        assertThat(row).containsEntry("call_scope", "DIRECT")
                .containsEntry("group_id", null)
                .containsEntry("target_user_id", CALLEE_ID)
                .containsEntry("conversation_id", CONV_ID);

        JsonNode room = liveKitRoom((String) row.get("room_name"));
        JsonNode maxParticipants = room.has("max_participants") ? room.get("max_participants") : room.get("maxParticipants");
        assertThat(maxParticipants.asInt()).isEqualTo(2);

        assertThat(GROUPS.groupNotifications).isEmpty();
        assertThat(GROUPS.userNotifications).singleElement().satisfies(ring -> {
            assertThat(ring.getUserIdsList()).containsExactly(CALLEE_ID.toString());
            assertThat(ring.getNotificationType()).isEqualTo(CallService.RING_NOTIFICATION_TYPE);
            assertThat(ring.getDataMap()).containsEntry("callScope", "DIRECT")
                    .containsEntry("targetUserId", CALLEE_ID.toString());
        });

        List<UUID> rung = jdbc.queryForList("SELECT user_id FROM call_rings WHERE call_id = ?", UUID.class, call.callId());
        assertThat(rung).containsExactly(CALLEE_ID);
        assertThat(callService.getActiveDirectCall(CALLEE_ID, CALLER_ID))
                .map(ActiveCallDto::call).contains(call);

        jdbc.update("UPDATE calls SET started_at = NOW() - INTERVAL '2 minutes' WHERE id = ?", call.callId());
        assertThat(autoEnd.endDueCalls()).isOne();

        List<CallHistoryItemDto> calleeHistory = historyStore.findByUser(CALLEE_ID, null, 20);
        assertThat(calleeHistory).singleElement().satisfies(item -> {
            assertThat(item.outcome()).isEqualTo(CallOutcome.MISSED);
            assertThat(item.answered()).isFalse();
            assertThat(item.call().callScope()).isEqualTo(CallScope.DIRECT);
            assertThat(item.call().endReason()).isEqualTo(CallEndReason.NO_ANSWER);
        });
        assertThat(historyStore.findByUser(CALLER_ID, null, 20)).singleElement().satisfies(item -> {
            assertThat(item.outcome()).isEqualTo(CallOutcome.OUTGOING);
            assertThat(item.answered()).isFalse();
        });
        assertThat(historyStore.findByUser(OUTSIDER_ID, null, 20)).isEmpty();
    }

    @Test
    void enforcesSingleOpenCallInEitherDirectionAndNonParticipantForbidden() {
        CallDto call = callService.startDirectCall(CALLER, CALLEE_ID, CallType.AUDIO, null);

        CallException reverse = catchThrowableOfType(CallException.class,
                () -> callService.startDirectCall(CALLEE, CALLER_ID, CallType.AUDIO, null));
        assertThat(reverse.getReason()).isEqualTo(CallException.Reason.CONFLICT);

        for (Runnable outsiderAction : List.<Runnable>of(
                () -> lifecycle.getCall(call.callId(), OUTSIDER_ID),
                () -> lifecycle.join(call.callId(), OUTSIDER, null),
                () -> lifecycle.decline(call.callId(), OUTSIDER_ID),
                () -> lifecycle.leave(call.callId(), OUTSIDER_ID),
                () -> lifecycle.end(call.callId(), OUTSIDER_ID)
        )) {
            assertThat(catchThrowableOfType(CallException.class, outsiderAction::run).getReason())
                    .isEqualTo(CallException.Reason.FORBIDDEN);
        }

        lifecycle.end(call.callId(), CALLEE_ID);
        CallDto second = callService.startDirectCall(CALLEE, CALLER_ID, CallType.VIDEO, null);
        assertThat(second.startedBy()).isEqualTo(CALLEE_ID);
        assertThat(second.targetUserId()).isEqualTo(CALLER_ID);
    }

    @Test
    void enforcesDirectCallRulesBlocksSharedGroupAndMaxDurationAutoEnd() {
        ruleService.updateRules(UUID.randomUUID(), "ORG", "org-1",
                new UpdateCallRulesRequest(null, null, 1, null, false));
        assertThat(catchThrowableOfType(CallException.class,
                () -> callService.startDirectCall(CALLER, CALLEE_ID, CallType.AUDIO, null)).getReason())
                .isEqualTo(CallException.Reason.FORBIDDEN);

        // Group calls stay unaffected when only direct_calls_enabled is false.
        assertThat(callService.startCall(new StartCallCommand(GROUP, CALLER_ID, CallType.AUDIO, null, "IN-KL", "org-1"))
                .status()).isEqualTo(CallStatus.RINGING);

        ruleService.updateRules(UUID.randomUUID(), "ORG", "org-1",
                new UpdateCallRulesRequest(null, null, 1, null, true));

        GROUPS.blocked.set(true);
        assertThat(catchThrowableOfType(CallException.class,
                () -> callService.startDirectCall(CALLER, CALLEE_ID, CallType.AUDIO, null)).getReason())
                .isEqualTo(CallException.Reason.FORBIDDEN);
        GROUPS.blocked.set(false);

        assertThat(catchThrowableOfType(CallException.class,
                () -> callService.startDirectCall(CALLER, OUTSIDER_ID, CallType.AUDIO, null)).getReason())
                .isEqualTo(CallException.Reason.FORBIDDEN);

        CallDto activeCall = callService.startDirectCall(CALLER, CALLEE_ID, CallType.AUDIO, null);
        lifecycle.join(activeCall.callId(), CALLEE, null);

        GROUPS.blocked.set(true);
        assertThat(catchThrowableOfType(CallException.class,
                () -> lifecycle.join(activeCall.callId(), CALLER, null)).getReason())
                .isEqualTo(CallException.Reason.FORBIDDEN);

        jdbc.update("UPDATE calls SET started_at = NOW() - INTERVAL '2 minutes' WHERE id = ?", activeCall.callId());
        assertThat(autoEnd.endDueCalls()).isOne();
        assertThat(jdbc.queryForObject("SELECT end_reason FROM calls WHERE id = ?", String.class, activeCall.callId()))
                .isEqualTo(CallEndReason.MAX_DURATION.name());
    }

    @Test
    void someoneWhoOnlyAcceptsCallsFromFriendsIsNotRungButGroupCallsAre() {
        GROUPS.friendsOnly.add(CALLEE_ID);
        CallException refused = catchThrowableOfType(CallException.class,
                () -> callService.startDirectCall(CALLER, CALLEE_ID, CallType.AUDIO, null));
        assertThat(refused.getReason()).isEqualTo(CallException.Reason.FORBIDDEN);
        assertThat(refused.getCode()).isEqualTo("CALL_NOT_ALLOWED");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM calls", Integer.class)).isZero();
        assertThat(GROUPS.userNotifications).isEmpty();

        assertThat(callService.startCall(new StartCallCommand(GROUP, CALLER_ID, CallType.AUDIO, null, "IN-KL", "org-1"))
                .status()).isEqualTo(CallStatus.RINGING);
        // Their own setting does not stop them from calling, and the answer to that call is not asked again.
        CallDto call = callService.startDirectCall(CALLEE, CALLER_ID, CallType.AUDIO, null);
        lifecycle.join(call.callId(), CALLER, null);
    }

    private JsonNode liveKitRoom(String name) {
        String response = RestClient.create()
                .post()
                .uri("http://" + LIVEKIT.getHost() + ":" + LIVEKIT.getMappedPort(7880)
                        + "/twirp/livekit.RoomService/ListRooms")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + signer.serviceToken("roomList"))
                .contentType(MediaType.APPLICATION_JSON)
                .body("{\"names\":[\"" + name + "\"]}")
                .retrieve()
                .body(String.class);
        JsonNode rooms = jsonMapper.readTree(response).get("rooms");
        assertThat(rooms).as("LiveKit rooms named %s", name).hasSize(1);
        return rooms.get(0);
    }

    private static Server startGroupServer() {
        try {
            return InProcessServerBuilder.forName(GROUP_SERVER_NAME).addService(GROUPS).build().start();
        } catch (IOException ex) {
            throw new IllegalStateException(ex);
        }
    }

    static final class FakeGroupService extends GroupServiceGrpc.GroupServiceImplBase {

        final Set<UUID> sharedMembers = ConcurrentHashMap.newKeySet();
        final Set<UUID> friendsOnly = ConcurrentHashMap.newKeySet();
        final AtomicBoolean blocked = new AtomicBoolean(false);
        final List<NotifyUsersRequest> userNotifications = new CopyOnWriteArrayList<>();
        final List<NotifyGroupRequest> groupNotifications = new CopyOnWriteArrayList<>();

        void reset() {
            sharedMembers.clear();
            friendsOnly.clear();
            blocked.set(false);
            userNotifications.clear();
            groupNotifications.clear();
        }

        @Override
        public void isMember(IsMemberRequest request, StreamObserver<IsMemberResponse> observer) {
            boolean member = request.getGroupId().equals(GROUP.toString())
                    && sharedMembers.contains(UUID.fromString(request.getUserId()));
            observer.onNext(IsMemberResponse.newBuilder().setIsMember(member).setRole("MEMBER").build());
            observer.onCompleted();
        }

        @Override
        public void canDirectCall(CanDirectCallRequest request, StreamObserver<DirectContactResponse> observer) {
            UUID target = UUID.fromString(request.getTargetId());
            boolean shares = sharedMembers.contains(UUID.fromString(request.getCallerId()))
                    && sharedMembers.contains(target);
            observer.onNext(DirectContactResponse.newBuilder()
                    .setAllowed(shares && !blocked.get() && !friendsOnly.contains(target))
                    .setBlocked(blocked.get())
                    .build());
            observer.onCompleted();
        }

        @Override
        public void isBlocked(IsBlockedRequest request, StreamObserver<IsBlockedResponse> observer) {
            observer.onNext(IsBlockedResponse.newBuilder().setBlocked(blocked.get()).build());
            observer.onCompleted();
        }

        @Override
        public void notifyUsers(NotifyUsersRequest request, StreamObserver<NotifyResponse> observer) {
            userNotifications.add(request);
            observer.onNext(NotifyResponse.newBuilder().setSuccess(true).setNotifiedCount(request.getUserIdsCount()).build());
            observer.onCompleted();
        }

        @Override
        public void notifyGroup(NotifyGroupRequest request, StreamObserver<NotifyResponse> observer) {
            groupNotifications.add(request);
            observer.onNext(NotifyResponse.newBuilder().setSuccess(true).setNotifiedCount(1).build());
            observer.onCompleted();
        }
    }
}
