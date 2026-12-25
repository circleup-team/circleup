package com.circleup.call.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

import com.circleup.call.calls.CallDto;
import com.circleup.call.calls.CallHistoryItemDto;
import com.circleup.call.calls.CallHistoryStore;
import com.circleup.call.calls.CallLifecycleService;
import com.circleup.call.calls.CallOutcome;
import com.circleup.call.calls.CallService;
import com.circleup.call.calls.CallType;
import com.circleup.call.calls.StartCallCommand;
import com.circleup.call.grpc.client.GroupServiceClient;
import com.circleup.call.grpc.client.GroupServiceException;
import com.circleup.call.livekit.LiveKitRoomClient;
import com.circleup.common.security.CurrentUser;
import io.grpc.Status;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** What each member finds in their call history, against real PostgreSQL and Redis. */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.NONE,
        properties = {
                "circleup.call.group-service.enabled=false",
                "circleup.grpc.enabled=false",
                "circleup.call.auto-end.enabled=false",
                "circleup.call.livekit.api-key=devkey",
                "circleup.call.livekit.api-secret=circleup-integration-test-secret-000000"})
@Testcontainers(disabledWithoutDocker = true)
class CallHistoryIntegrationTest {

    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID CALLER = UUID.randomUUID();
    private static final UUID ANNA = UUID.randomUUID();
    private static final UUID BEN = UUID.randomUUID();
    private static final UUID CARA = UUID.randomUUID();

    @Container
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:16-alpine");
    @Container
    static final GenericContainer<?> REDIS = new GenericContainer<>("redis:7-alpine").withExposedPorts(6379);

    @DynamicPropertySource
    static void containerProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.data.redis.host", REDIS::getHost);
        registry.add("spring.data.redis.port", () -> REDIS.getMappedPort(6379));
    }

    @MockitoBean
    private GroupServiceClient groups;
    @MockitoBean
    private LiveKitRoomClient liveKit;
    @Autowired
    private CallService calls;
    @Autowired
    private CallLifecycleService lifecycle;
    @Autowired
    private CallHistoryStore history;
    @Autowired
    private JdbcTemplate jdbc;

    @BeforeEach
    void reset() {
        jdbc.update("DELETE FROM calls");
        when(groups.isMember(any(), any())).thenReturn(true);
        when(groups.memberRole(any(), any())).thenReturn(Optional.of("MEMBER"));
        when(groups.getMemberIds(GROUP)).thenReturn(Set.of(CALLER, ANNA, BEN, CARA));
    }

    @Test
    void eachMemberSeesTheirOwnSideOfTheCall() {
        CallDto call = start();
        lifecycle.join(call.callId(), user(ANNA), null);
        lifecycle.decline(call.callId(), BEN);

        assertThat(only(CARA).outcome()).as("still ringing").isEqualTo(CallOutcome.WAITING);

        CallDto ended = lifecycle.end(call.callId(), CALLER);

        assertThat(only(CALLER)).isEqualTo(new CallHistoryItemDto(ended, CallOutcome.OUTGOING, true));
        assertThat(only(ANNA).outcome()).isEqualTo(CallOutcome.JOINED);
        assertThat(only(BEN).outcome()).isEqualTo(CallOutcome.DECLINED);
        assertThat(only(CARA).outcome()).isEqualTo(CallOutcome.MISSED);
        assertThat(history.findByUser(UUID.randomUUID(), null, 10)).as("a stranger sees nothing").isEmpty();
    }

    @Test
    void aCallOnlyTheCallerJoinedWasNotAnswered() {
        CallDto call = start();
        lifecycle.join(call.callId(), user(CALLER), null);
        lifecycle.end(call.callId(), CALLER);

        assertThat(only(CALLER).answered()).isFalse();
    }

    @Test
    void pagesFollowEachOtherNewestFirst() {
        List<UUID> ids = List.of(startAndEnd(), startAndEnd(), startAndEnd());

        List<CallHistoryItemDto> first = history.findByUser(ANNA, null, 2);
        assertThat(first).extracting(item -> item.call().callId()).containsExactly(ids.get(2), ids.get(1));
        assertThat(history.findByUser(ANNA, ids.get(1), 2)).extracting(item -> item.call().callId())
                .containsExactly(ids.get(0));
    }

    @Test
    void theCallStartsEvenIfWhoWasRungCannotBeRecorded() {
        when(groups.getMemberIds(GROUP))
                .thenThrow(new GroupServiceException("GetMemberIds", Status.UNAVAILABLE.asRuntimeException()));

        assertThat(only(CALLER, start()).outcome()).isEqualTo(CallOutcome.OUTGOING);
        assertThat(history.findByUser(ANNA, null, 10)).isEmpty();
    }

    private UUID startAndEnd() {
        CallDto call = start();
        lifecycle.end(call.callId(), CALLER);
        return call.callId();
    }

    private CallDto start() {
        return calls.startCall(new StartCallCommand(GROUP, CALLER, CallType.AUDIO, null, "IN-KL", null));
    }

    private CallHistoryItemDto only(UUID userId) {
        List<CallHistoryItemDto> found = history.findByUser(userId, null, 10);
        assertThat(found).hasSize(1);
        return found.getFirst();
    }

    private CallHistoryItemDto only(UUID userId, CallDto call) {
        CallHistoryItemDto item = only(userId);
        assertThat(item.call().callId()).isEqualTo(call.callId());
        return item;
    }

    private static CurrentUser user(UUID userId) {
        return new CurrentUser(userId, "USER", "IN-KL", null);
    }
}
