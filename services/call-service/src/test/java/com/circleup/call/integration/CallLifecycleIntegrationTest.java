package com.circleup.call.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.circleup.call.calls.CallDto;
import com.circleup.call.calls.CallEndReason;
import com.circleup.call.calls.CallLifecycleService;
import com.circleup.call.calls.CallService;
import com.circleup.call.calls.CallStatus;
import com.circleup.call.calls.CallType;
import com.circleup.call.calls.JoinCallRequest;
import com.circleup.call.calls.JoinCallResponse;
import com.circleup.call.calls.StartCallCommand;
import com.circleup.call.calls.StartCallRequest;
import com.circleup.call.calls.UpdateMediaRequest;
import com.circleup.call.exception.CallException;
import com.circleup.call.exception.CallException.Reason;
import com.circleup.call.grpc.client.GroupServiceClient;
import com.circleup.call.livekit.LiveKitRoomClient;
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
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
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
 * Join, decline, leave, end and media state (FR-CALL-03 to 07) against real PostgreSQL, Redis and
 * LiveKit. Group Service is an in-process gRPC fake, reached through the real {@link GroupServiceClient}.
 */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.NONE,
        properties = {
                "circleup.call.group-service.enabled=false",
                "circleup.grpc.enabled=false",
                "circleup.call.auto-end.enabled=false"})
@Testcontainers(disabledWithoutDocker = true)
class CallLifecycleIntegrationTest {

    private static final String LIVEKIT_SECRET = "circleup-integration-test-secret-000000";
    private static final String GROUP_SERVER_NAME = "call-it-lifecycle-groups";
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
        registry.add("circleup.call.livekit.api-url", CallLifecycleIntegrationTest::liveKitUrl);
        registry.add("circleup.call.livekit.ws-url", () -> "wss://livekit.example.com");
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
    private CallRuleService ruleService;
    @Autowired
    private LiveKitRoomClient liveKit;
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

    @Test
    void aCallFromRingToLastLeave() {
        CallDto call = start(CallType.VIDEO);

        JoinCallResponse callerJoin = lifecycle.join(call.callId(), user(CALLER), null);
        assertThat(callerJoin.call().status()).as("the caller alone does not answer").isEqualTo(CallStatus.RINGING);
        assertThat(callerJoin.url()).isEqualTo("wss://livekit.example.com");
        assertThat(callerJoin.roomName()).isEqualTo(roomName(call));
        assertThat(callerJoin.participant().videoOn()).isTrue();
        assertThat(liveKitAccepts(callerJoin.token())).as("LiveKit accepts the join token").isTrue();
        String[] forgedToken = signer.joinToken(roomName(call), CALLER.toString(), Map.of(), List.of(),
                Duration.ofMinutes(1)).token().split("\\.");
        forgedToken[2] = (forgedToken[2].charAt(0) == 'A' ? "B" : "A") + forgedToken[2].substring(1);
        assertThat(liveKitAccepts(String.join(".", forgedToken))).as("but not a forged one").isFalse();

        JoinCallResponse annaJoin = lifecycle.join(call.callId(), user(ANNA), new JoinCallRequest(true, false));
        assertThat(annaJoin.call().status()).isEqualTo(CallStatus.ACTIVE);
        assertThat(annaJoin.participant().muted()).isTrue();
        assertThat(annaJoin.participant().videoOn()).isFalse();
        assertThat(callStatus(call)).isEqualTo("ACTIVE");

        lifecycle.updateMedia(call.callId(), user(ANNA), new UpdateMediaRequest(false, true));
        assertThat(lifecycle.getCall(call.callId(), BEN).participants())
                .extracting(p -> p.userId() + ":" + p.muted() + ":" + p.videoOn())
                .containsExactlyInAnyOrder(CALLER + ":false:true", ANNA + ":false:true");

        CallDto afterAnna = lifecycle.leave(call.callId(), ANNA);
        assertThat(afterAnna.status()).isEqualTo(CallStatus.ACTIVE);
        assertThat(presentCount(call)).isOne();
        assertThat(liveKitRooms(roomName(call))).hasSize(1);

        CallDto afterCaller = lifecycle.leave(call.callId(), CALLER);
        assertThat(afterCaller.status()).isEqualTo(CallStatus.ENDED);
        assertThat(afterCaller.endReason()).isEqualTo(CallEndReason.EVERYONE_LEFT);
        assertThat(afterCaller.endedAt()).isNotNull();
        assertThat(presentCount(call)).isZero();
        assertThat(liveKitRooms(roomName(call))).as("the room is closed").isEmpty();
        assertThat(GROUPS.groupNotifications).extracting(NotifyGroupRequest::getNotificationType)
                .containsExactly(CallService.RING_NOTIFICATION_TYPE, CallLifecycleService.ENDED_NOTIFICATION_TYPE);
        assertThat(GROUPS.groupNotifications.get(1).getDataMap()).containsEntry("endReason", "EVERYONE_LEFT");

        assertRefused(() -> lifecycle.join(call.callId(), user(BEN), null), Reason.CONFLICT, "This call has ended");
        assertThat(callService.getActiveCall(GROUP, BEN)).isEmpty();
    }

    @Test
    void leavingAndJoiningAgainGivesASecondStay() {
        CallDto call = start(CallType.AUDIO);
        lifecycle.join(call.callId(), user(CALLER), null);
        lifecycle.join(call.callId(), user(ANNA), null);

        lifecycle.leave(call.callId(), ANNA);
        lifecycle.join(call.callId(), user(ANNA), null);

        assertThat(jdbc.queryForObject("SELECT count(*) FROM call_participants WHERE call_id = ? AND user_id = ?",
                Integer.class, call.callId(), ANNA)).isEqualTo(2);
        assertThat(presentCount(call)).isEqualTo(2);
    }

    @Test
    void joiningTwiceKeepsOneStay() {
        CallDto call = start(CallType.VIDEO);
        lifecycle.join(call.callId(), user(ANNA), null);

        JoinCallResponse again = lifecycle.join(call.callId(), user(ANNA), new JoinCallRequest(true, null));

        assertThat(again.participant().muted()).isTrue();
        assertThat(again.participant().videoOn()).isTrue();
        assertThat(presentCount(call)).isOne();
    }

    @Test
    void whenEveryoneButTheCallerDeclinesTheCallEnds() {
        CallDto call = start(CallType.AUDIO);
        lifecycle.join(call.callId(), user(CALLER), null);

        CallDto afterAnna = lifecycle.decline(call.callId(), ANNA);
        assertThat(afterAnna.status()).isEqualTo(CallStatus.RINGING);
        assertThat(GROUPS.userNotifications).singleElement().satisfies(declined -> {
            assertThat(declined.getNotificationType()).isEqualTo(CallLifecycleService.DECLINED_NOTIFICATION_TYPE);
            assertThat(declined.getUserIdsList()).containsExactly(CALLER.toString());
            assertThat(declined.getDataMap()).containsEntry("userId", ANNA.toString());
        });

        assertThat(lifecycle.decline(call.callId(), ANNA).status()).as("declining twice").isEqualTo(CallStatus.RINGING);
        assertThat(GROUPS.userNotifications).hasSize(1);

        CallDto afterBen = lifecycle.decline(call.callId(), BEN);
        assertThat(afterBen.status()).isEqualTo(CallStatus.ENDED);
        assertThat(afterBen.endReason()).isEqualTo(CallEndReason.EVERYONE_DECLINED);
        assertThat(presentCount(call)).as("the caller is taken out too").isZero();
        assertThat(liveKitRooms(roomName(call))).isEmpty();
    }

    @Test
    void someoneWhoDeclinedCanStillJoinAndNoLongerCountsAsDeclined() {
        CallDto call = start(CallType.AUDIO);
        lifecycle.decline(call.callId(), ANNA);

        lifecycle.join(call.callId(), user(ANNA), null);

        assertThat(jdbc.queryForObject("SELECT count(*) FROM call_declines WHERE call_id = ?", Integer.class,
                call.callId())).isZero();
        assertRefused(() -> lifecycle.decline(call.callId(), ANNA), Reason.CONFLICT,
                "You are in this call. Leave it instead");
        assertRefused(() -> lifecycle.decline(call.callId(), CALLER), Reason.CONFLICT,
                "You started this call. End it instead");
    }

    @Test
    void aCallToChosenMembersRingsOnlyThemAndEndsWhenTheyDecline() {
        CallDto call = startWith(List.of(ANNA));
        lifecycle.join(call.callId(), user(CALLER), null);

        assertThat(GROUPS.groupNotifications).as("the group is not rung").isEmpty();
        assertThat(GROUPS.userNotifications).singleElement().satisfies(ring -> {
            assertThat(ring.getNotificationType()).isEqualTo(CallService.RING_NOTIFICATION_TYPE);
            assertThat(ring.getUserIdsList()).containsExactly(ANNA.toString());
        });
        assertThat(callService.getActiveCall(GROUP, BEN)).as("the others can still find it").isPresent();

        CallDto declined = lifecycle.decline(call.callId(), ANNA);
        assertThat(declined.endReason()).as("Ben was not asked").isEqualTo(CallEndReason.EVERYONE_DECLINED);
        assertThat(GROUPS.groupNotifications).as("Ben hears nothing of the end either").isEmpty();
        assertThat(GROUPS.userNotifications.getLast()).satisfies(ended -> {
            assertThat(ended.getNotificationType()).isEqualTo(CallLifecycleService.ENDED_NOTIFICATION_TYPE);
            assertThat(ended.getUserIdsList()).contains(ANNA.toString(), CALLER.toString())
                    .doesNotContain(BEN.toString());
        });
    }

    @Test
    void onlyMembersOfTheGroupCanBeChosen() {
        for (List<UUID> chosen : List.of(List.<UUID>of(), List.of(CALLER), List.of(ANNA, UUID.randomUUID()))) {
            assertThat(catchThrowableOfType(IllegalArgumentException.class, () -> startWith(chosen)))
                    .hasMessage("Choose members of this group");
        }
        assertThat(callService.getActiveCall(GROUP, CALLER)).isEmpty();
    }

    @Test
    void someoneWhoDeclinedOrLeftCanBeRungAgain() {
        CallDto call = start(CallType.VIDEO);
        lifecycle.join(call.callId(), user(CALLER), null);
        lifecycle.join(call.callId(), user(ANNA), null);
        lifecycle.leave(call.callId(), ANNA);
        lifecycle.decline(call.callId(), BEN);
        jdbc.update("UPDATE call_rings SET rung_at = rung_at - INTERVAL '30 seconds'");
        assertThat(lifecycle.getCall(call.callId(), CALLER).away())
                .extracting(away -> away.userId() + ":" + (away.declinedAt() != null) + ":" + (away.leftAt() != null))
                .containsExactlyInAnyOrder(ANNA + ":false:true", BEN + ":true:false");
        GROUPS.userNotifications.clear();

        assertThat(lifecycle.ring(call.callId(), user(CALLER), List.of(ANNA)).rungUserIds()).containsExactly(ANNA);
        assertThat(GROUPS.userNotifications).singleElement().satisfies(ring -> {
            assertThat(ring.getNotificationType()).isEqualTo(CallService.RING_NOTIFICATION_TYPE);
            assertThat(ring.getUserIdsList()).containsExactly(ANNA.toString());
            assertThat(ring.getDataMap()).containsEntry("rungBy", CALLER.toString())
                    .containsEntry("callId", call.callId().toString());
        });

        assertThat(lifecycle.ring(call.callId(), user(CALLER), null).rungUserIds())
                .as("everyone who is away, but not Anna twice in a row").containsExactly(BEN);
        lifecycle.join(call.callId(), user(ANNA), null);
        lifecycle.leave(call.callId(), ANNA);
        assertThat(lifecycle.ring(call.callId(), user(CALLER), List.of(ANNA)).rungUserIds())
                .as("Anna answered that ring and left").containsExactly(ANNA);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM call_declines WHERE call_id = ?", Integer.class,
                call.callId())).as("the old decline is gone").isZero();
    }

    @Test
    void theCallerWhoLeftCanBeRungAndDecline() {
        CallDto call = start(CallType.AUDIO);
        lifecycle.join(call.callId(), user(CALLER), null);
        lifecycle.join(call.callId(), user(ANNA), null);
        lifecycle.leave(call.callId(), CALLER);

        assertThat(lifecycle.ring(call.callId(), user(ANNA), List.of(CALLER)).rungUserIds()).containsExactly(CALLER);
        assertThat(lifecycle.decline(call.callId(), CALLER).status()).isEqualTo(CallStatus.ACTIVE);
    }

    @Test
    void someoneNotCalledAtFirstCanBeRungLater() {
        CallDto call = startWith(List.of(ANNA));
        lifecycle.join(call.callId(), user(CALLER), null);
        lifecycle.ring(call.callId(), user(CALLER), List.of(BEN));

        assertThat(lifecycle.decline(call.callId(), ANNA).status()).as("Ben is ringing too")
                .isEqualTo(CallStatus.RINGING);
        assertThat(lifecycle.decline(call.callId(), BEN).endReason()).isEqualTo(CallEndReason.EVERYONE_DECLINED);
    }

    @Test
    void onlySomeoneInAnOpenCallCanRingItsMembers() {
        CallDto call = start(CallType.AUDIO);
        assertRefused(() -> lifecycle.ring(call.callId(), user(ANNA), List.of(BEN)), Reason.CONFLICT,
                "Join the call to ring someone");
        lifecycle.join(call.callId(), user(CALLER), null);
        assertThat(catchThrowableOfType(IllegalArgumentException.class,
                () -> lifecycle.ring(call.callId(), user(CALLER), List.of(UUID.randomUUID())))).isNotNull();
        lifecycle.end(call.callId(), CALLER);
        assertRefused(() -> lifecycle.ring(call.callId(), user(CALLER), null), Reason.CONFLICT,
                "This call has ended");
    }

    @Test
    void anAnsweredCallDoesNotEndWhenTheRestDecline() {
        CallDto call = start(CallType.AUDIO);
        lifecycle.join(call.callId(), user(ANNA), null);

        assertThat(lifecycle.decline(call.callId(), BEN).status()).isEqualTo(CallStatus.ACTIVE);
    }

    @Test
    void theCallerEndsTheCallForEveryone() {
        CallDto call = start(CallType.VIDEO);
        lifecycle.join(call.callId(), user(CALLER), null);
        lifecycle.join(call.callId(), user(ANNA), null);

        assertRefused(() -> lifecycle.end(call.callId(), ANNA), Reason.FORBIDDEN,
                "Only the person who started the call or a group admin can end it for everyone");

        CallDto ended = lifecycle.end(call.callId(), CALLER);

        assertThat(ended.status()).isEqualTo(CallStatus.ENDED);
        assertThat(ended.endReason()).isEqualTo(CallEndReason.ENDED_BY_USER);
        assertThat(jdbc.queryForObject("SELECT ended_by FROM calls WHERE id = ?", UUID.class, call.callId()))
                .isEqualTo(CALLER);
        assertThat(presentCount(call)).isZero();
        assertThat(liveKitRooms(roomName(call))).isEmpty();
        NotifyGroupRequest announced = GROUPS.groupNotifications.getLast();
        assertThat(announced.getNotificationType()).isEqualTo(CallLifecycleService.ENDED_NOTIFICATION_TYPE);
        assertThat(announced.getExcludeUserIdsList()).containsExactly(CALLER.toString());

        assertThat(lifecycle.end(call.callId(), CALLER)).as("ending again changes nothing").isEqualTo(ended);
        assertThat(lifecycle.leave(call.callId(), ANNA)).isEqualTo(ended);
        assertRefused(() -> lifecycle.updateMedia(call.callId(), user(ANNA), new UpdateMediaRequest(true, null)),
                Reason.CONFLICT, "This call has ended");
    }

    @Test
    void aGroupAdminMayEndSomeoneElsesCall() {
        GROUPS.roles.put(BEN, "ADMIN");
        CallDto call = start(CallType.AUDIO);

        assertThat(lifecycle.end(call.callId(), BEN).endReason()).isEqualTo(CallEndReason.ENDED_BY_USER);
        assertThat(jdbc.queryForObject("SELECT ended_by FROM calls WHERE id = ?", UUID.class, call.callId()))
                .isEqualTo(BEN);
    }

    @Test
    void aCallIsFullAtTheMaxParticipantsOfItsOrg() {
        ruleService.updateRules(UUID.randomUUID(), "ORG", "org-1", new UpdateCallRulesRequest(null, 2, null, null));
        CallDto call = start(CallType.AUDIO);
        lifecycle.join(call.callId(), user(CALLER), null);
        lifecycle.join(call.callId(), user(ANNA), null);

        assertRefused(() -> lifecycle.join(call.callId(), user(BEN), null), Reason.CONFLICT, "This call is full");
        assertThat(lifecycle.join(call.callId(), user(ANNA), null).participant().userId())
                .as("someone already in may join again").isEqualTo(ANNA);

        lifecycle.leave(call.callId(), ANNA);
        assertThat(lifecycle.join(call.callId(), user(BEN), null).participant().userId()).isEqualTo(BEN);
    }

    @Test
    void ofManySimultaneousJoinsOnlyAsManyAsFitGetIn() throws Exception {
        ruleService.updateRules(UUID.randomUUID(), "ORG", "org-1", new UpdateCallRulesRequest(null, 3, null, null));
        CallDto call = start(CallType.AUDIO);
        List<UUID> joiners = new ArrayList<>();
        for (int i = 0; i < 8; i++) {
            UUID member = UUID.randomUUID();
            GROUPS.roles.put(member, "MEMBER");
            joiners.add(member);
        }

        List<Reason> outcomes = race(joiners.stream()
                .<Callable<Reason>>map(member -> () -> {
                    lifecycle.join(call.callId(), user(member), null);
                    return null;
                })
                .toList());

        assertThat(outcomes).filteredOn(reason -> reason == null).hasSize(3);
        assertThat(outcomes).filteredOn(reason -> reason != null).hasSize(5).containsOnly(Reason.CONFLICT);
        assertThat(presentCount(call)).isEqualTo(3);
        assertThat(callStatus(call)).isEqualTo("ACTIVE");
    }

    @Test
    void whenTheLastTwoLeaveAtOnceTheCallEndsOnce() throws Exception {
        CallDto call = start(CallType.AUDIO);
        lifecycle.join(call.callId(), user(CALLER), null);
        lifecycle.join(call.callId(), user(ANNA), null);

        List<Reason> outcomes = race(List.of(
                () -> {
                    lifecycle.leave(call.callId(), CALLER);
                    return null;
                },
                () -> {
                    lifecycle.leave(call.callId(), ANNA);
                    return null;
                }));

        assertThat(outcomes).containsOnlyNulls();
        assertThat(callStatus(call)).isEqualTo("ENDED");
        assertThat(presentCount(call)).isZero();
        assertThat(GROUPS.groupNotifications).filteredOn(
                n -> n.getNotificationType().equals(CallLifecycleService.ENDED_NOTIFICATION_TYPE)).hasSize(1);
    }

    @Test
    void videoIsRefusedInAnAudioCallAndWhereTheRulesForbidIt() {
        CallDto audio = start(CallType.AUDIO);
        assertRefused(() -> lifecycle.join(audio.callId(), user(ANNA), new JoinCallRequest(null, true)),
                Reason.FORBIDDEN, "Video is not allowed in this call");
        assertThat(lifecycle.join(audio.callId(), user(ANNA), null).participant().videoOn()).isFalse();
        assertRefused(() -> lifecycle.updateMedia(audio.callId(), user(ANNA), new UpdateMediaRequest(null, true)),
                Reason.FORBIDDEN, "Video is not allowed in this call");
        lifecycle.end(audio.callId(), CALLER);

        CallDto video = start(CallType.VIDEO);
        ruleService.updateRules(UUID.randomUUID(), "REGION", "IN-TN",
                new UpdateCallRulesRequest(null, null, null, false));
        CurrentUser benInTamilNadu = new CurrentUser(BEN, "USER", "IN-TN", null);
        JoinCallResponse joined = lifecycle.join(video.callId(), benInTamilNadu, null);
        assertThat(joined.participant().videoOn()).isFalse();
        assertThat(publishSources(joined.token())).containsExactly("microphone");
    }

    @Test
    void mediaCanOnlyBeSetByThoseInTheCall() {
        CallDto call = start(CallType.VIDEO);

        assertRefused(() -> lifecycle.updateMedia(call.callId(), user(ANNA), new UpdateMediaRequest(true, null)),
                Reason.CONFLICT, "You are not in this call");
    }

    @Test
    void strangersLearnNothingAboutACall() {
        CallDto call = start(CallType.AUDIO);
        UUID stranger = UUID.randomUUID();

        assertRefused(() -> lifecycle.getCall(call.callId(), stranger), Reason.FORBIDDEN,
                "You are not a member of this group");
        assertRefused(() -> lifecycle.join(call.callId(), user(stranger), null), Reason.FORBIDDEN,
                "You are not a member of this group");
        assertRefused(() -> lifecycle.decline(call.callId(), stranger), Reason.FORBIDDEN,
                "You are not a member of this group");
        assertRefused(() -> lifecycle.leave(call.callId(), stranger), Reason.FORBIDDEN,
                "You are not a member of this group");
        assertRefused(() -> lifecycle.end(call.callId(), stranger), Reason.FORBIDDEN,
                "You are not a member of this group");
        assertRefused(() -> lifecycle.join(UUID.randomUUID(), user(CALLER), null), Reason.NOT_FOUND, "Call not found");
    }

    @Test
    void liveKitTreatsARoomOrParticipantThatIsGoneAsDone() {
        assertThatCode(() -> liveKit.removeParticipant("no-such-room", "nobody")).doesNotThrowAnyException();
        assertThatCode(() -> liveKit.deleteRoom("no-such-room")).doesNotThrowAnyException();

        CallDto call = start(CallType.AUDIO);
        assertThatCode(() -> liveKit.removeParticipant(roomName(call), "nobody")).doesNotThrowAnyException();
    }

    private CallDto start(CallType type) {
        return callService.startCall(new StartCallCommand(GROUP, CALLER, type, null, "IN-KL", "org-1"));
    }

    private CallDto startWith(List<UUID> chosen) {
        return callService.startCall(StartCallCommand.byUser(user(CALLER), GROUP,
                new StartCallRequest(CallType.AUDIO, chosen)));
    }

    private static CurrentUser user(UUID userId) {
        return new CurrentUser(userId, "USER", "IN-KL", "org-1");
    }

    private String roomName(CallDto call) {
        return jdbc.queryForObject("SELECT room_name FROM calls WHERE id = ?", String.class, call.callId());
    }

    private String callStatus(CallDto call) {
        return jdbc.queryForObject("SELECT status FROM calls WHERE id = ?", String.class, call.callId());
    }

    private int presentCount(CallDto call) {
        return jdbc.queryForObject("SELECT count(*) FROM call_participants WHERE call_id = ? AND left_at IS NULL",
                Integer.class, call.callId());
    }

    private List<String> publishSources(String token) {
        String payload = new String(java.util.Base64.getUrlDecoder().decode(token.split("\\.")[1]),
                java.nio.charset.StandardCharsets.UTF_8);
        return jsonMapper.readTree(payload).get("video").get("canPublishSources").valueStream()
                .map(JsonNode::asString).toList();
    }

    /** LiveKit's own check of a token, done before a client opens its WebSocket. */
    private boolean liveKitAccepts(String token) {
        return RestClient.create().get()
                .uri(liveKitUrl() + "/rtc/validate?access_token={token}", token)
                .exchange((request, response) -> response.getStatusCode().is2xxSuccessful());
    }

    /** Asks LiveKit itself which of these rooms exist. */
    private JsonNode liveKitRooms(String name) {
        String response = RestClient.create()
                .post()
                .uri(liveKitUrl() + "/twirp/livekit.RoomService/ListRooms")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + signer.serviceToken("roomList"))
                .contentType(MediaType.APPLICATION_JSON)
                .body("{\"names\":[\"" + name + "\"]}")
                .retrieve()
                .body(String.class);
        JsonNode rooms = jsonMapper.readTree(response).get("rooms");
        return rooms == null ? jsonMapper.createArrayNode() : rooms;
    }

    /** Runs the tasks at the same moment; each result is null or the reason it was refused. */
    private static List<Reason> race(List<Callable<Reason>> tasks) throws Exception {
        CountDownLatch go = new CountDownLatch(1);
        List<Future<Reason>> futures = new ArrayList<>();
        try (ExecutorService pool = Executors.newFixedThreadPool(tasks.size())) {
            for (Callable<Reason> task : tasks) {
                futures.add(pool.submit(() -> {
                    go.await();
                    try {
                        return task.call();
                    } catch (CallException ex) {
                        return ex.getReason();
                    }
                }));
            }
            go.countDown();
            List<Reason> reasons = new ArrayList<>();
            for (Future<Reason> future : futures) {
                reasons.add(future.get());
            }
            return reasons;
        }
    }

    private static void assertRefused(Runnable action, Reason reason, String message) {
        CallException ex = catchThrowableOfType(CallException.class, action::run);
        assertThat(ex).as("expected a CallException").isNotNull();
        assertThat(ex.getReason()).isEqualTo(reason);
        assertThat(ex.getMessage()).isEqualTo(message);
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

        /** Members of {@link #GROUP} and their roles. */
        final Map<UUID, String> roles = new ConcurrentHashMap<>();
        final List<NotifyGroupRequest> groupNotifications = new CopyOnWriteArrayList<>();
        final List<NotifyUsersRequest> userNotifications = new CopyOnWriteArrayList<>();

        void reset() {
            roles.clear();
            groupNotifications.clear();
            userNotifications.clear();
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
            userNotifications.add(request);
            observer.onNext(NotifyResponse.newBuilder().setSuccess(true).build());
            observer.onCompleted();
        }
    }
}
