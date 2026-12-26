package com.circleup.call.integration;

import static org.assertj.core.api.Assertions.assertThat;

import com.circleup.call.autoend.CallAutoEndService;
import com.circleup.call.calls.ActiveCallDto;
import com.circleup.call.calls.CallDto;
import com.circleup.call.calls.CallEndAnnouncer;
import com.circleup.call.calls.CallLifecycleService;
import com.circleup.call.calls.CallPresence;
import com.circleup.call.calls.CallService;
import com.circleup.call.calls.CallType;
import com.circleup.call.calls.StartCallCommand;
import com.circleup.call.grpc.client.GroupServiceClient;
import com.circleup.call.livekit.LiveKitTokenSigner;
import com.circleup.call.rules.CallRuleService;
import com.circleup.call.rules.UpdateCallRulesRequest;
import com.circleup.common.security.CurrentUser;
import com.circleup.proto.group.GetMemberIdsRequest;
import com.circleup.proto.group.GetMemberIdsResponse;
import com.circleup.proto.group.GroupServiceGrpc;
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
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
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
 * The auto-end job and the Redis participant set (task D-06) against real PostgreSQL, Redis and
 * LiveKit. The job's schedule is off; each test runs it at the moment it wants, after moving the
 * start of a call back in time.
 */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.NONE,
        properties = {
                "circleup.call.group-service.enabled=false",
                "circleup.grpc.enabled=false",
                "circleup.call.auto-end.enabled=false",
                "circleup.call.auto-end.ring-timeout=PT1M"
        })
@Testcontainers(disabledWithoutDocker = true)
class CallAutoEndIntegrationTest {

    private static final String LIVEKIT_SECRET = "circleup-integration-test-secret-000000";
    private static final String GROUP_SERVER_NAME = "call-it-auto-end-groups";
    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID CALLER = UUID.randomUUID();
    private static final UUID ANNA = UUID.randomUUID();
    private static final UUID BEN = UUID.randomUUID();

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
        registry.add("circleup.call.livekit.api-url", CallAutoEndIntegrationTest::liveKitUrl);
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
        GROUPS.roles.put(CALLER, "MEMBER");
        GROUPS.roles.put(ANNA, "MEMBER");
        GROUPS.roles.put(BEN, "MEMBER");
    }

    // Auto-end

    @Test
    void aRingNobodyAnswersEndsAfterTheRingTimeout() {
        CallDto call = start();
        lifecycle.join(call.callId(), user(CALLER), null);

        startedAgo(call, Duration.ofSeconds(50));
        assertThat(autoEnd.endDueCalls()).as("still ringing").isZero();

        startedAgo(call, Duration.ofSeconds(61));
        assertThat(autoEnd.endDueCalls()).isOne();

        assertThat(row(call)).containsEntry("status", "ENDED").containsEntry("end_reason", "NO_ANSWER");
        assertThat(row(call).get("ended_by")).isNull();
        assertThat(presentCount(call)).as("the caller is taken out").isZero();
        assertThat(liveKitRoomExists(roomName(call))).isFalse();
        assertThat(redis.hasKey(CallPresence.key(call.callId()))).isFalse();
        NotifyGroupRequest ended = GROUPS.groupNotifications.getLast();
        assertThat(ended.getNotificationType()).isEqualTo(CallEndAnnouncer.ENDED_NOTIFICATION_TYPE);
        assertThat(ended.getMessage()).isEqualTo("Nobody answered the group call");
        assertThat(ended.getExcludeUserIdsList()).isEmpty();
        assertThat(ended.getDataMap()).containsEntry("endReason", "NO_ANSWER");

        assertThat(callService.getActiveCall(GROUP, CALLER)).isEmpty();
        assertThat(autoEnd.endDueCalls()).as("an ended call is not ended again").isZero();
        assertThat(GROUPS.groupNotifications).hasSize(2);
    }

    @Test
    void ringingAgainGivesAnotherFullRing() {
        CallDto call = start();
        lifecycle.join(call.callId(), user(CALLER), null);
        startedAgo(call, Duration.ofSeconds(90));
        jdbc.update("UPDATE call_rings SET rung_at = rung_at - INTERVAL '90 seconds'");

        lifecycle.ring(call.callId(), user(CALLER), List.of(ANNA));
        assertThat(autoEnd.endDueCalls()).as("Anna's phone rings").isZero();

        jdbc.update("UPDATE calls SET last_rung_at = last_rung_at - INTERVAL '61 seconds'");
        assertThat(autoEnd.endDueCalls()).isOne();
        assertThat(row(call)).containsEntry("end_reason", "NO_ANSWER");
    }

    @Test
    void anAnsweredCallRunsUntilTheMaxDurationOfItsOrg() {
        CallDto call = start();
        lifecycle.join(call.callId(), user(CALLER), null);
        lifecycle.join(call.callId(), user(ANNA), null);

        startedAgo(call, Duration.ofMinutes(10));
        assertThat(autoEnd.endDueCalls()).as("answered, so no ring timeout").isZero();

        ruleService.updateRules(UUID.randomUUID(), "ORG", "org-1", new UpdateCallRulesRequest(null, null, 10, null));
        assertThat(autoEnd.endDueCalls()).as("lowering the rule ends longer calls").isOne();

        assertThat(row(call)).containsEntry("status", "ENDED").containsEntry("end_reason", "MAX_DURATION");
        assertThat(presentCount(call)).isZero();
        assertThat(liveKitRoomExists(roomName(call))).isFalse();
        assertThat(GROUPS.groupNotifications.getLast().getMessage()).isEqualTo("The group call reached its time limit");
    }

    @Test
    void theGlobalMaxDurationAppliesWhereNothingElseIsSet() {
        CallDto call = start();
        lifecycle.join(call.callId(), user(ANNA), null);

        startedAgo(call, Duration.ofMinutes(59));
        assertThat(autoEnd.endDueCalls()).isZero();
        startedAgo(call, Duration.ofMinutes(60));
        assertThat(autoEnd.endDueCalls()).isOne();
        assertThat(row(call)).containsEntry("end_reason", "MAX_DURATION");
    }

    @Test
    void runsOnSeveralInstancesAtOnceEndAndAnnounceEachCallOnce() throws Exception {
        CallDto call = start();
        startedAgo(call, Duration.ofMinutes(2));

        int instances = 4;
        CountDownLatch go = new CountDownLatch(1);
        List<Future<Integer>> runs = new ArrayList<>();
        try (ExecutorService pool = Executors.newFixedThreadPool(instances)) {
            for (int i = 0; i < instances; i++) {
                runs.add(pool.submit(() -> {
                    go.await();
                    return autoEnd.endDueCalls();
                }));
            }
            go.countDown();
            int ended = 0;
            for (Future<Integer> run : runs) {
                ended += run.get();
            }
            assertThat(ended).isOne();
        }
        assertThat(GROUPS.groupNotifications).filteredOn(
                n -> n.getNotificationType().equals(CallEndAnnouncer.ENDED_NOTIFICATION_TYPE)).hasSize(1);
    }

    @Test
    void aNewCallCanStartOnceTheOldOneEndedByItself() {
        CallDto old = start();
        startedAgo(old, Duration.ofMinutes(5));
        autoEnd.endDueCalls();

        CallDto next = start();

        assertThat(next.callId()).isNotEqualTo(old.callId());
    }

    // Redis participant set

    @Test
    void theParticipantSetFollowsJoinsAndLeaves() {
        CallDto call = start();
        String key = CallPresence.key(call.callId());
        assertThat(redis.opsForSet().members(key)).containsExactly("_");
        assertThat(redis.getExpire(key)).as("max duration plus grace, in seconds")
                .isBetween(Duration.ofMinutes(69).toSeconds(), Duration.ofMinutes(70).toSeconds());
        assertThat(activeParticipants()).isEmpty();

        lifecycle.join(call.callId(), user(CALLER), null);
        lifecycle.join(call.callId(), user(ANNA), null);
        assertThat(redis.opsForSet().members(key)).containsExactlyInAnyOrder("_", CALLER.toString(), ANNA.toString());
        assertThat(activeParticipants()).isEqualTo(sorted(CALLER, ANNA));

        lifecycle.leave(call.callId(), ANNA);
        assertThat(activeParticipants()).containsExactly(CALLER);

        lifecycle.end(call.callId(), CALLER);
        assertThat(redis.hasKey(key)).isFalse();
    }

    @Test
    void aLostParticipantSetIsRebuiltFromTheDatabase() {
        CallDto call = start();
        lifecycle.join(call.callId(), user(CALLER), null);
        lifecycle.join(call.callId(), user(BEN), null);
        String key = CallPresence.key(call.callId());
        redis.delete(key);

        lifecycle.join(call.callId(), user(ANNA), null);
        assertThat(redis.hasKey(key)).as("a join does not create a set with only the joiner").isFalse();

        assertThat(activeParticipants()).isEqualTo(sorted(CALLER, ANNA, BEN));
        assertThat(redis.opsForSet().members(key))
                .containsExactlyInAnyOrder("_", CALLER.toString(), ANNA.toString(), BEN.toString());
        assertThat(redis.getExpire(key)).as("a rebuilt set lives briefly").isBetween(1L, 60L);
    }

    private CallDto start() {
        return callService.startCall(new StartCallCommand(GROUP, CALLER, CallType.AUDIO, null, "IN-KL", "org-1"));
    }

    private List<UUID> activeParticipants() {
        return callService.getActiveCall(GROUP, CALLER).map(ActiveCallDto::participantIds).orElseThrow();
    }

    private static List<UUID> sorted(UUID... ids) {
        return java.util.Arrays.stream(ids).sorted(Comparator.comparing(UUID::toString)).toList();
    }

    private static CurrentUser user(UUID userId) {
        return new CurrentUser(userId, "USER", "IN-KL", "org-1");
    }

    /** Moves the start of the call back, as if it had started that long ago. */
    private void startedAgo(CallDto call, Duration ago) {
        jdbc.update("UPDATE calls SET started_at = NOW() - make_interval(secs => ?) WHERE id = ?",
                (double) ago.toSeconds(), call.callId());
    }

    private Map<String, Object> row(CallDto call) {
        return jdbc.queryForMap("SELECT status, end_reason, ended_by FROM calls WHERE id = ?", call.callId());
    }

    private String roomName(CallDto call) {
        return jdbc.queryForObject("SELECT room_name FROM calls WHERE id = ?", String.class, call.callId());
    }

    private int presentCount(CallDto call) {
        return jdbc.queryForObject("SELECT count(*) FROM call_participants WHERE call_id = ? AND left_at IS NULL",
                Integer.class, call.callId());
    }

    /** Asks LiveKit itself, so the test does not trust Call Service's own account. */
    private boolean liveKitRoomExists(String name) {
        String response = RestClient.create()
                .post()
                .uri(liveKitUrl() + "/twirp/livekit.RoomService/ListRooms")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + signer.serviceToken("roomList"))
                .contentType(MediaType.APPLICATION_JSON)
                .body("{\"names\":[\"" + name + "\"]}")
                .retrieve()
                .body(String.class);
        JsonNode rooms = jsonMapper.readTree(response).get("rooms");
        return rooms != null && !rooms.isEmpty();
    }

    private static String liveKitUrl() {
        return "http://" + LIVEKIT.getHost() + ":" + LIVEKIT.getMappedPort(7880);
    }

    private static Server startGroupServer() {
        try {
            return InProcessServerBuilder.forName(GROUP_SERVER_NAME).addService(GROUPS).build().start();
        } catch (IOException ex) {
            throw new IllegalStateException(ex);
        }
    }

    static final class FakeGroupService extends GroupServiceGrpc.GroupServiceImplBase {

        final Map<UUID, String> roles = new ConcurrentHashMap<>();
        final List<NotifyGroupRequest> groupNotifications = new CopyOnWriteArrayList<>();

        void reset() {
            roles.clear();
            groupNotifications.clear();
        }

        @Override
        public void isMember(IsMemberRequest request, StreamObserver<IsMemberResponse> observer) {
            String role = request.getGroupId().equals(GROUP.toString())
                    ? roles.get(UUID.fromString(request.getUserId()))
                    : null;
            IsMemberResponse.Builder response = IsMemberResponse.newBuilder().setIsMember(role != null);
            if (role != null) {
                response.setRole(role);
            }
            observer.onNext(response.build());
            observer.onCompleted();
        }

        @Override
        public void getMemberIds(GetMemberIdsRequest request, StreamObserver<GetMemberIdsResponse> observer) {
            observer.onNext(GetMemberIdsResponse.newBuilder()
                    .addAllUserIds(roles.keySet().stream().map(UUID::toString).toList())
                    .build());
            observer.onCompleted();
        }

        @Override
        public void notifyGroup(NotifyGroupRequest request, StreamObserver<NotifyResponse> observer) {
            groupNotifications.add(request);
            observer.onNext(NotifyResponse.newBuilder().setSuccess(true).build());
            observer.onCompleted();
        }

        @Override
        public void notifyUsers(NotifyUsersRequest request, StreamObserver<NotifyResponse> observer) {
            observer.onNext(NotifyResponse.newBuilder().setSuccess(true).build());
            observer.onCompleted();
        }
    }
}
