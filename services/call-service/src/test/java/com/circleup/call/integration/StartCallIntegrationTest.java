package com.circleup.call.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.circleup.call.calls.ActiveCallDto;
import com.circleup.call.calls.AdminCallDto;
import com.circleup.call.calls.AdminCallsResponse;
import com.circleup.call.calls.CallDto;
import com.circleup.call.calls.CallService;
import com.circleup.call.calls.CallStatus;
import com.circleup.call.calls.CallType;
import com.circleup.call.calls.StartCallCommand;
import com.circleup.call.exception.CallException;
import com.circleup.call.grpc.client.GroupServiceClient;
import com.circleup.call.livekit.LiveKitTokenSigner;
import com.circleup.call.rules.CallRuleService;
import com.circleup.call.rules.UpdateCallRulesRequest;
import com.circleup.proto.group.GroupServiceGrpc;
import com.circleup.proto.group.IsMemberRequest;
import com.circleup.proto.group.IsMemberResponse;
import com.circleup.proto.group.NotifyGroupRequest;
import com.circleup.proto.group.NotifyResponse;
import io.grpc.Server;
import io.grpc.Status;
import io.grpc.inprocess.InProcessChannelBuilder;
import io.grpc.inprocess.InProcessServerBuilder;
import io.grpc.stub.StreamObserver;
import java.io.IOException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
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

/**
 * Starts calls against real PostgreSQL, Redis and LiveKit (with the repo's {@code livekit.yaml}).
 * Group Service is an in-process gRPC fake, reached through the real {@link GroupServiceClient}.
 */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.NONE,
        properties = {
                "circleup.call.group-service.enabled=false",
                "circleup.grpc.enabled=false",
                "circleup.call.auto-end.enabled=false"})
@Testcontainers(disabledWithoutDocker = true)
class StartCallIntegrationTest {

    private static final String LIVEKIT_SECRET = "circleup-integration-test-secret-000000";
    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID CALLER = UUID.randomUUID();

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
                    GroupServiceGrpc.newBlockingStub(InProcessChannelBuilder.forName("call-it-groups").build()),
                    Duration.ofSeconds(2));
        }
    }

    @Autowired
    private CallService callService;
    @Autowired
    private CallRuleService ruleService;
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
        jdbc.update("DELETE FROM rules WHERE scope <> 'GLOBAL'");
        jdbc.update("UPDATE rules SET calls_enabled = TRUE, max_participants = 8, max_duration_minutes = 60, "
                + "video_allowed = TRUE, updated_by = NULL");
        redis.execute((RedisCallback<Void>) connection -> {
            connection.serverCommands().flushDb();
            return null;
        });
        GROUPS.reset();
        GROUPS.members.add(CALLER);
    }

    @Test
    void startsARingingCallWithARealLiveKitRoomAndRingsTheOthers() {
        CallDto call = callService.startCall(command(CALLER, CallType.VIDEO));

        assertThat(call.status()).isEqualTo(CallStatus.RINGING);
        Map<String, Object> row = jdbc.queryForMap("SELECT * FROM calls WHERE id = ?", call.callId());
        assertThat(row).containsEntry("group_id", GROUP).containsEntry("status", "RINGING")
                .containsEntry("type", "VIDEO").containsEntry("started_by", CALLER)
                .containsEntry("region", "IN-KL").containsEntry("org_id", "org-1");
        assertThat(row.get("ended_at")).isNull();

        JsonNode room = liveKitRoom((String) row.get("room_name"));
        assertThat(intField(room, "max_participants", "maxParticipants")).isEqualTo(8);
        assertThat(intField(room, "empty_timeout", "emptyTimeout")).isEqualTo(300);
        JsonNode metadata = jsonMapper.readTree(room.get("metadata").asString());
        assertThat(metadata.get("callId").asString()).isEqualTo(call.callId().toString());

        assertThat(GROUPS.notifications).singleElement().satisfies(ring -> {
            assertThat(ring.getGroupId()).isEqualTo(GROUP.toString());
            assertThat(ring.getNotificationType()).isEqualTo(CallService.RING_NOTIFICATION_TYPE);
            assertThat(ring.getExcludeUserIdsList()).containsExactly(CALLER.toString());
            assertThat(ring.getDataMap()).containsEntry("callId", call.callId().toString())
                    .containsEntry("callType", "VIDEO");
        });
        assertThat(callService.getActiveCall(GROUP, CALLER)).map(ActiveCallDto::call).contains(call);
    }

    @Test
    void theRoomAdmitsAsManyAsTheCallersOrgAllows() {
        ruleService.updateRules(UUID.randomUUID(), "ORG", "org-1", new UpdateCallRulesRequest(null, 3, null, null));

        callService.startCall(command(CALLER, CallType.AUDIO));

        String roomName = jdbc.queryForObject("SELECT room_name FROM calls WHERE group_id = ?", String.class, GROUP);
        assertThat(intField(liveKitRoom(roomName), "max_participants", "maxParticipants")).isEqualTo(3);
    }

    @Test
    void aGroupHasOneOpenCallAtATime() {
        CallDto first = callService.startCall(command(CALLER, CallType.AUDIO));
        UUID other = UUID.randomUUID();
        GROUPS.members.add(other);

        CallException ex = catchThrowableOfType(
                CallException.class, () -> callService.startCall(command(other, CallType.VIDEO)));

        assertThat(ex.getReason()).isEqualTo(CallException.Reason.CONFLICT);
        assertThat(GROUPS.notifications).hasSize(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM calls", Integer.class)).isOne();

        jdbc.update("UPDATE calls SET status = 'ENDED', ended_at = NOW() WHERE id = ?", first.callId());
        assertThat(callService.getActiveCall(GROUP, CALLER)).isEmpty();
        assertThat(callService.startCall(command(other, CallType.VIDEO)).startedBy()).isEqualTo(other);
    }

    @Test
    void ofManySimultaneousStartsExactlyOneWins() throws Exception {
        int callers = 8;
        List<UUID> members = new ArrayList<>();
        for (int i = 0; i < callers; i++) {
            UUID member = UUID.randomUUID();
            members.add(member);
            GROUPS.members.add(member);
        }

        CountDownLatch go = new CountDownLatch(1);
        List<Future<CallException.Reason>> outcomes = new ArrayList<>();
        try (ExecutorService pool = Executors.newFixedThreadPool(callers)) {
            for (UUID member : members) {
                outcomes.add(pool.submit(() -> {
                    go.await();
                    try {
                        callService.startCall(command(member, CallType.AUDIO));
                        return null;
                    } catch (CallException ex) {
                        return ex.getReason();
                    }
                }));
            }
            go.countDown();
            List<CallException.Reason> reasons = new ArrayList<>();
            for (Future<CallException.Reason> outcome : outcomes) {
                reasons.add(outcome.get());
            }

            assertThat(reasons).filteredOn(reason -> reason == null).hasSize(1);
            assertThat(reasons).filteredOn(reason -> reason != null)
                    .hasSize(callers - 1).containsOnly(CallException.Reason.CONFLICT);
        }
        assertThat(jdbc.queryForObject("SELECT count(*) FROM calls WHERE group_id = ?", Integer.class, GROUP))
                .isOne();
        assertThat(GROUPS.notifications).hasSize(1);
    }

    @Test
    void theRulesAndMembershipAreCheckedBeforeAnythingIsCreated() {
        ruleService.updateRules(UUID.randomUUID(), "REGION", "IN-KL", new UpdateCallRulesRequest(null, null, null, false));
        assertThat(catchThrowableOfType(CallException.class,
                () -> callService.startCall(command(CALLER, CallType.VIDEO))).getReason())
                .isEqualTo(CallException.Reason.FORBIDDEN);

        UUID stranger = UUID.randomUUID();
        assertThat(catchThrowableOfType(CallException.class,
                () -> callService.startCall(command(stranger, CallType.AUDIO))).getMessage())
                .isEqualTo("You are not a member of this group");

        ruleService.updateRules(UUID.randomUUID(), "ORG", "org-1", new UpdateCallRulesRequest(false, null, null, null));
        assertThat(catchThrowableOfType(CallException.class,
                () -> callService.startCall(command(CALLER, CallType.AUDIO))).getMessage())
                .isEqualTo("Calls are turned off");

        assertThat(jdbc.queryForObject("SELECT count(*) FROM calls", Integer.class)).isZero();
        assertThat(GROUPS.notifications).isEmpty();
    }

    @Test
    void aCallStandsWhenGroupServiceCannotRing() {
        GROUPS.failNotify.set(true);

        CallDto call = callService.startCall(command(CALLER, CallType.AUDIO));

        assertThat(callService.getActiveCall(GROUP, CALLER)).map(ActiveCallDto::call).contains(call);
    }

    @Test
    void adminsSeeEveryOpenCallNewestFirstButNoEndedOnes() {
        CallDto newest = callService.startCall(command(CALLER, CallType.VIDEO));
        UUID olderGroup = UUID.randomUUID();
        UUID older = UUID.randomUUID();
        jdbc.update("INSERT INTO calls (id, group_id, room_name, type, status, started_by, region, org_id, started_at) "
                        + "VALUES (?, ?, 'call-older', 'AUDIO', 'ACTIVE', ?, 'EU', NULL, NOW() - INTERVAL '10 minutes')",
                older, olderGroup, CALLER);
        jdbc.update("INSERT INTO calls (id, group_id, room_name, type, status, started_by, region, started_at, ended_at) "
                        + "VALUES (?, ?, 'call-ended', 'AUDIO', 'ENDED', ?, 'EU', NOW() - INTERVAL '1 minute', NOW())",
                UUID.randomUUID(), UUID.randomUUID(), CALLER);

        AdminCallsResponse all = callService.listOpenCalls(CallService.DEFAULT_ADMIN_CALLS);

        assertThat(all.total()).isEqualTo(2);
        assertThat(all.items()).extracting(AdminCallDto::callId).containsExactly(newest.callId(), older);
        AdminCallDto first = all.items().getFirst();
        assertThat(first.groupId()).isEqualTo(GROUP);
        assertThat(first.status()).isEqualTo(CallStatus.RINGING);
        assertThat(first.region()).isEqualTo("IN-KL");
        assertThat(first.orgId()).isEqualTo("org-1");
        assertThat(first.participantIds()).isEmpty();
        AdminCallDto second = all.items().get(1);
        assertThat(second.groupId()).isEqualTo(olderGroup);
        assertThat(second.status()).isEqualTo(CallStatus.ACTIVE);
        assertThat(second.orgId()).isNull();

        AdminCallsResponse cut = callService.listOpenCalls(1);
        assertThat(cut.total()).isEqualTo(2);
        assertThat(cut.items()).extracting(AdminCallDto::callId).containsExactly(newest.callId());
    }

    private static StartCallCommand command(UUID caller, CallType type) {
        return new StartCallCommand(GROUP, caller, type, null, "IN-KL", "org-1");
    }

    /** Asks LiveKit itself for the room, so the test does not trust Call Service's own account. */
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

    /** LiveKit's JSON may use the proto field name or its camelCase form. */
    private static int intField(JsonNode node, String protoName, String jsonName) {
        JsonNode value = node.has(protoName) ? node.get(protoName) : node.get(jsonName);
        assertThat(value).as(protoName).isNotNull();
        return value.asInt();
    }

    private static Server startGroupServer() {
        try {
            return InProcessServerBuilder.forName("call-it-groups").addService(GROUPS).build().start();
        } catch (IOException ex) {
            throw new IllegalStateException(ex);
        }
    }

    static final class FakeGroupService extends GroupServiceGrpc.GroupServiceImplBase {

        final Set<UUID> members = ConcurrentHashMap.newKeySet();
        final List<NotifyGroupRequest> notifications = new CopyOnWriteArrayList<>();
        final AtomicBoolean failNotify = new AtomicBoolean();

        void reset() {
            members.clear();
            notifications.clear();
            failNotify.set(false);
        }

        @Override
        public void isMember(IsMemberRequest request, StreamObserver<IsMemberResponse> observer) {
            boolean member = request.getGroupId().equals(GROUP.toString())
                    && members.contains(UUID.fromString(request.getUserId()));
            observer.onNext(IsMemberResponse.newBuilder().setIsMember(member).setRole("MEMBER").build());
            observer.onCompleted();
        }

        @Override
        public void notifyGroup(NotifyGroupRequest request, StreamObserver<NotifyResponse> observer) {
            if (failNotify.get()) {
                observer.onError(Status.UNAVAILABLE.asRuntimeException());
                return;
            }
            notifications.add(request);
            observer.onNext(NotifyResponse.newBuilder()
                    .setSuccess(true).setNotifiedCount(members.size() - 1).build());
            observer.onCompleted();
        }
    }
}
