package com.circleup.chat.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.circleup.chat.grpc.client.GroupServiceClient;
import com.circleup.chat.live.ChatEvent;
import com.circleup.chat.live.ChatWebSocketHandler;
import com.circleup.chat.messages.MessageHistoryResponse;
import com.circleup.chat.messages.MessageService;
import com.circleup.chat.messages.MessageType;
import com.circleup.chat.polls.CreatePollRequest;
import com.circleup.chat.polls.PollDto;
import com.circleup.chat.polls.PollService;
import com.circleup.chat.polls.VotePollRequest;
import com.circleup.common.security.CurrentUser;
import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * End-to-end poll persistence (Flyway V4), single/multi-choice vote replacement, history loading,
 * and live {@code POLL_UPDATED} Redis/WebSocket fan-out against real PostgreSQL and Redis.
 */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.NONE,
        properties = {"circleup.chat.group-service.enabled=false", "circleup.grpc.enabled=false"})
@Testcontainers(disabledWithoutDocker = true)
class PollIntegrationTest {

    private static final Duration WAIT = Duration.ofSeconds(5);
    private static final UUID GROUP = UUID.randomUUID();
    private static final CurrentUser ASHA = new CurrentUser(UUID.randomUUID(), "USER", "IN-KL");
    private static final CurrentUser RAVI = new CurrentUser(UUID.randomUUID(), "USER", "IN-KL");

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
    private GroupServiceClient groupServiceClient;

    @Autowired
    private PollService pollService;
    @Autowired
    private MessageService messageService;
    @Autowired
    private ChatWebSocketHandler socketHandler;
    @Autowired
    private JdbcTemplate jdbc;
    @Autowired
    private ObjectMapper json;

    private final CopyOnWriteArrayList<WebSocketSession> openSockets = new CopyOnWriteArrayList<>();

    @BeforeEach
    void setupGroup() {
        jdbc.update("DELETE FROM messages");
        when(groupServiceClient.isMember(GROUP, ASHA.userId())).thenReturn(true);
        when(groupServiceClient.isMember(GROUP, RAVI.userId())).thenReturn(true);
    }

    @AfterEach
    void closeSockets() throws Exception {
        for (WebSocketSession socket : openSockets) {
            socketHandler.afterConnectionClosed(socket, CloseStatus.NORMAL);
        }
        openSockets.clear();
    }

    @Test
    void singleChoiceReplacesVoteMultiChoiceAccumulatesAndEmitsLivePollUpdated() throws Exception {
        List<String> ashaFrames = new CopyOnWriteArrayList<>();
        openSession(ASHA.userId(), ashaFrames);
        await().atMost(WAIT).until(() -> ashaFrames.stream().anyMatch(f -> f.contains("\"SUBSCRIBED\"")));

        PollDto single = pollService.create(
                ASHA, GROUP, new CreatePollRequest("Weekend spot?", List.of("Munnar", "Wayanad"), false, null))
                .message()
                .poll();
        UUID munnar = single.options().get(0).id();
        UUID wayanad = single.options().get(1).id();

        PollDto afterFirst = pollService.vote(RAVI, GROUP, single.messageId(), new VotePollRequest(munnar, null));
        assertThat(afterFirst.totalVotes()).isEqualTo(1);
        assertThat(afterFirst.options().get(0).voteCount()).isEqualTo(1);
        assertThat(afterFirst.options().get(0).votedByMe()).isTrue();

        PollDto afterSwitch = pollService.vote(RAVI, GROUP, single.messageId(), new VotePollRequest(wayanad, null));
        assertThat(afterSwitch.totalVotes()).isEqualTo(1);
        assertThat(afterSwitch.options().get(0).voteCount()).isZero();
        assertThat(afterSwitch.options().get(0).votedByMe()).isFalse();
        assertThat(afterSwitch.options().get(1).voteCount()).isEqualTo(1);
        assertThat(afterSwitch.options().get(1).votedByMe()).isTrue();

        await().atMost(WAIT).until(() -> ashaFrames.stream().anyMatch(f -> {
            JsonNode node = json.readTree(f);
            return ChatEvent.POLL_UPDATED.equals(node.path("type").asString(""))
                    && node.path("poll").path("options").get(1).path("voteCount").asInt() == 1;
        }));

        PollDto multi = pollService.create(
                ASHA, GROUP, new CreatePollRequest("Bring snacks?", List.of("Chips", "Fruit"), true, null))
                .message()
                .poll();
        UUID chips = multi.options().get(0).id();
        UUID fruit = multi.options().get(1).id();

        pollService.vote(ASHA, GROUP, multi.messageId(), new VotePollRequest(chips, null));
        PollDto both = pollService.vote(ASHA, GROUP, multi.messageId(), new VotePollRequest(fruit, null));
        assertThat(both.totalVotes()).isEqualTo(2);
        assertThat(both.options()).allSatisfy(opt -> assertThat(opt.voteCount()).isEqualTo(1));

        MessageHistoryResponse history = messageService.history(ASHA.userId(), GROUP, null, 10);
        assertThat(history.items()).anySatisfy(item -> {
            if (item.messageId().equals(multi.messageId())) {
                assertThat(item.type()).isEqualTo(MessageType.POLL);
                assertThat(item.poll().totalVotes()).isEqualTo(2);
                assertThat(item.poll().options()).allSatisfy(opt -> assertThat(opt.votedByMe()).isTrue());
            }
        });
    }

    private void openSession(UUID userId, List<String> received) throws Exception {
        WebSocketSession session = mock(WebSocketSession.class);
        Map<String, Object> attrs = new HashMap<>();
        attrs.put(ChatWebSocketHandler.USER_ID_ATTRIBUTE, userId);
        when(session.getId()).thenReturn(UUID.randomUUID().toString());
        when(session.getAttributes()).thenReturn(attrs);
        when(session.isOpen()).thenReturn(true);
        doAnswer(call -> {
            TextMessage msg = call.getArgument(0);
            received.add(msg.getPayload());
            return null;
        }).when(session).sendMessage(any());
        socketHandler.afterConnectionEstablished(session);
        openSockets.add(session);
        socketHandler.handleMessage(session, new TextMessage("{\"type\":\"SUBSCRIBE\",\"groupId\":\"" + GROUP + "\"}"));
    }
}
