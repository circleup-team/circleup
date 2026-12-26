package com.circleup.chat.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.after;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.chat.grpc.client.GroupServiceClient;
import com.circleup.chat.live.ChatWebSocketHandler;
import com.circleup.chat.messages.MessageDto;
import com.circleup.chat.messages.MessageService;
import com.circleup.chat.notify.OfflineMemberNotifier;
import com.circleup.chat.reads.ChatReadService;
import com.circleup.common.security.CurrentUser;
import java.time.Duration;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketMessage;
import org.springframework.web.socket.WebSocketSession;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * D-20 end to end inside Chat Service, against real PostgreSQL and Redis: a member with the chat
 * open on {@code /ws/chat} gets messages and deletions through Redis Pub/Sub, the members who are
 * away are notified once through Group Service, unread counts follow the read position, and SYSTEM
 * messages arrive like any other.
 */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.NONE,
        properties = {"circleup.chat.group-service.enabled=false", "circleup.grpc.enabled=false"})
@Testcontainers(disabledWithoutDocker = true)
class ChatLiveIntegrationTest {

    private static final Duration WAIT = Duration.ofSeconds(5);
    private static final UUID GROUP = UUID.randomUUID();
    private static final CurrentUser ASHA = new CurrentUser(UUID.randomUUID(), "USER", "IN-KL");
    private static final CurrentUser RAVI = new CurrentUser(UUID.randomUUID(), "USER", "IN-KL");
    private static final CurrentUser MEERA = new CurrentUser(UUID.randomUUID(), "USER", "IN-KL");
    private static final UUID OUTSIDER = UUID.randomUUID();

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
    private MessageService messageService;
    @Autowired
    private ChatReadService readService;
    @Autowired
    private ChatWebSocketHandler socketHandler;
    @Autowired
    private ObjectMapper json;
    @Autowired
    private JdbcTemplate jdbc;
    @Autowired
    private StringRedisTemplate redis;

    private final List<FakeSocket> sockets = new CopyOnWriteArrayList<>();

    @BeforeEach
    void reset() {
        jdbc.update("DELETE FROM chat_reads");
        jdbc.update("DELETE FROM messages");
        redis.execute((RedisCallback<Void>) connection -> {
            connection.serverCommands().flushDb();
            return null;
        });
        when(groupServiceClient.isMember(any(), any())).thenReturn(false);
        for (CurrentUser member : List.of(ASHA, RAVI, MEERA)) {
            when(groupServiceClient.isMember(GROUP, member.userId())).thenReturn(true);
        }
        when(groupServiceClient.memberIds(GROUP)).thenReturn(List.of(ASHA.userId(), RAVI.userId(), MEERA.userId()));
        when(groupServiceClient.groupName(GROUP)).thenReturn(Optional.of("Goa trip"));
    }

    @AfterEach
    void closeSockets() throws Exception {
        for (FakeSocket socket : sockets) {
            socket.close();
        }
    }

    @Test

    @Tag("TC-CHAT-04")
    void aMemberWithTheChatOpenGetsTheMessageLiveAndOnlyTheAwayMemberIsNotified() throws Exception {
        FakeSocket ravi = connect(RAVI.userId());
        ravi.send("{\"type\":\"SUBSCRIBE\",\"groupId\":\"" + GROUP + "\"}");
        assertThat(ravi.frame(0).path("type").asString()).isEqualTo("SUBSCRIBED");

        MessageDto sent = messageService.send(ASHA, GROUP, "Reached the beach", null).message();

        JsonNode event = ravi.awaitFrame(1);
        assertThat(event.path("type").asString()).isEqualTo("MESSAGE");
        assertThat(event.path("message").path("messageId").asString()).isEqualTo(sent.messageId().toString());
        assertThat(event.path("message").path("body").asString()).isEqualTo("Reached the beach");

        @SuppressWarnings("unchecked")
        ArgumentCaptor<Collection<UUID>> excluded = ArgumentCaptor.forClass(Collection.class);
        verify(groupServiceClient, timeout(WAIT.toMillis())).notifyGroup(eq(GROUP),
                eq(OfflineMemberNotifier.NOTIFICATION_TYPE), eq("New message in Goa trip"), eq("Reached the beach"),
                excluded.capture(), eq(Map.of("groupId", GROUP.toString(), "messageId", sent.messageId().toString())));
        assertThat(excluded.getValue()).containsExactlyInAnyOrder(ASHA.userId(), RAVI.userId());
    }

    @Test

    @Tag("TC-CHAT-05")
    void anAwayMemberIsNotifiedOnceUntilTheyReadTheChat() {
        MessageDto first = messageService.send(ASHA, GROUP, "one", null).message();
        verify(groupServiceClient, timeout(WAIT.toMillis()))
                .notifyGroup(eq(GROUP), anyString(), anyString(), eq("one"), anyCollection(), anyMap());

        messageService.send(ASHA, GROUP, "two", null);
        verify(groupServiceClient, after(1000).never())
                .notifyGroup(eq(GROUP), anyString(), anyString(), eq("two"), anyCollection(), anyMap());

        readService.markRead(RAVI.userId(), GROUP, first.messageId());
        messageService.send(ASHA, GROUP, "three", null);
        @SuppressWarnings("unchecked")
        ArgumentCaptor<Collection<UUID>> excluded = ArgumentCaptor.forClass(Collection.class);
        verify(groupServiceClient, timeout(WAIT.toMillis()))
                .notifyGroup(eq(GROUP), anyString(), anyString(), eq("three"), excluded.capture(), anyMap());
        // Meera was told about "one" and has not read since; Ravi read, so he hears about "three".
        assertThat(excluded.getValue()).containsExactlyInAnyOrder(ASHA.userId(), MEERA.userId());
    }

    @Test

    @Tag("TC-CHAT-06")
    void unreadCountsOthersMessagesAfterTheReadPositionAndNeverGoesBack() {
        assertThat(readService.unread(RAVI.userId(), GROUP).unreadCount()).isZero();

        MessageDto one = messageService.send(ASHA, GROUP, "one", null).message();
        messageService.send(ASHA, GROUP, "two", null);
        MessageDto mine = messageService.send(RAVI, GROUP, "mine", null).message();
        MessageDto three = messageService.send(ASHA, GROUP, "three", null).message();

        // Sending moved Ravi's position to his own message, so only "three" is new to him.
        assertThat(readService.unread(RAVI.userId(), GROUP).unreadCount()).isEqualTo(1);
        assertThat(readService.unread(MEERA.userId(), GROUP).unreadCount()).isEqualTo(4);
        // Asha's own "three" came after Ravi's message, so she has read everything.
        assertThat(readService.unread(ASHA.userId(), GROUP).unreadCount()).isZero();

        assertThat(readService.markRead(MEERA.userId(), GROUP, three.messageId()).unreadCount()).isZero();
        // An older message from another tab does not move the position back.
        assertThat(readService.markRead(MEERA.userId(), GROUP, one.messageId()))
                .satisfies(r -> {
                    assertThat(r.unreadCount()).isZero();
                    assertThat(r.lastReadMessageId()).isEqualTo(three.messageId());
                });

        // A deleted message no longer counts.
        messageService.delete(ASHA.userId(), GROUP, three.messageId());
        assertThat(readService.unread(RAVI.userId(), GROUP).unreadCount()).isZero();
        assertThat(mine.senderId()).isEqualTo(RAVI.userId());
    }

    @Test

    @Tag("TC-CHAT-07")
    void aDeletionReachesTheOpenChatsAndTheHistoryKeepsItsPlace() throws Exception {
        FakeSocket ravi = connect(RAVI.userId());
        ravi.send("{\"type\":\"SUBSCRIBE\",\"groupId\":\"" + GROUP + "\"}");
        ravi.awaitFrame(0);
        // Sent after subscribing: live delivery is asynchronous, so an earlier message could still
        // arrive here and shift the frames.
        MessageDto sent = messageService.send(ASHA, GROUP, "wrong group, sorry", null).message();
        assertThat(ravi.awaitFrame(1).path("type").asString()).isEqualTo("MESSAGE");

        messageService.delete(ASHA.userId(), GROUP, sent.messageId());

        JsonNode event = ravi.awaitFrame(2);
        assertThat(event.path("type").asString()).isEqualTo("DELETED");
        assertThat(event.path("message").path("deleted").asBoolean()).isTrue();
        assertThat(event.path("message").path("body").isNull()).isTrue();
        assertThat(messageService.history(RAVI.userId(), GROUP, null, null).items())
                .singleElement()
                .satisfies(m -> {
                    assertThat(m.deleted()).isTrue();
                    assertThat(m.body()).isNull();
                });
        assertThat(jdbc.queryForObject("SELECT deleted_by FROM messages WHERE id = ?", UUID.class, sent.messageId()))
                .isEqualTo(ASHA.userId());
    }

    @Test

    @Tag("TC-CHAT-07")
    void aSystemMessageArrivesLiveCountsAsUnreadAndNotifiesNobody() throws Exception {
        FakeSocket ravi = connect(RAVI.userId());
        ravi.send("{\"type\":\"SUBSCRIBE\",\"groupId\":\"" + GROUP + "\"}");
        ravi.awaitFrame(0);

        MessageDto system = messageService.postSystemMessage(GROUP, "Video call started");

        JsonNode event = ravi.awaitFrame(1);
        assertThat(event.path("message").path("type").asString()).isEqualTo("SYSTEM");
        assertThat(event.path("message").path("senderId").isNull()).isTrue();
        assertThat(readService.unread(MEERA.userId(), GROUP).unreadCount()).isEqualTo(1);
        assertThat(system.senderId()).isNull();
        verify(groupServiceClient, after(500).never())
                .notifyGroup(any(), anyString(), anyString(), anyString(), anyCollection(), anyMap());
    }

    @Test

    @Tag("TC-CHAT-04")
    void aNonMemberCannotFollowTheChatAndUnsubscribingStopsDelivery() throws Exception {
        FakeSocket outsider = connect(OUTSIDER);
        outsider.send("{\"type\":\"SUBSCRIBE\",\"groupId\":\"" + GROUP + "\"}");
        JsonNode refused = outsider.frame(0);
        assertThat(refused.path("type").asString()).isEqualTo("ERROR");
        assertThat(refused.path("message").asString()).isEqualTo("You are not a member of this group");

        FakeSocket ravi = connect(RAVI.userId());
        ravi.send("{\"type\":\"SUBSCRIBE\",\"groupId\":\"" + GROUP + "\"}");
        ravi.send("{\"type\":\"UNSUBSCRIBE\",\"groupId\":\"" + GROUP + "\"}");
        ravi.send("{\"type\":\"PING\"}");
        assertThat(ravi.frame(1).path("type").asString()).isEqualTo("UNSUBSCRIBED");
        assertThat(ravi.frame(2).path("type").asString()).isEqualTo("PONG");

        messageService.send(ASHA, GROUP, "anyone?", null);
        // Ravi is away again, so he is notified instead of getting it live.
        @SuppressWarnings("unchecked")
        ArgumentCaptor<Collection<UUID>> excluded = ArgumentCaptor.forClass(Collection.class);
        verify(groupServiceClient, timeout(WAIT.toMillis()))
                .notifyGroup(eq(GROUP), anyString(), anyString(), eq("anyone?"), excluded.capture(), anyMap());
        assertThat(excluded.getValue()).containsExactly(ASHA.userId());
        assertThat(outsider.frames).hasSize(1);
        assertThat(ravi.frames).hasSize(3);
    }

    @Test

    @Tag("TC-CHAT-05")
    void closingTheSocketMakesTheMemberAwayAgain() throws Exception {
        FakeSocket ravi = connect(RAVI.userId());
        ravi.send("{\"type\":\"SUBSCRIBE\",\"groupId\":\"" + GROUP + "\"}");
        assertThat(redis.opsForZSet().size("chat:presence:" + GROUP)).isEqualTo(1);

        ravi.close();

        assertThat(redis.opsForZSet().size("chat:presence:" + GROUP)).isZero();
    }

    private FakeSocket connect(UUID userId) throws Exception {
        FakeSocket socket = new FakeSocket(userId);
        sockets.add(socket);
        socketHandler.afterConnectionEstablished(socket.session);
        return socket;
    }

    /** A {@code /ws/chat} connection as the handler sees it after a signed-in handshake. */
    private final class FakeSocket {

        private final WebSocketSession session = mock(WebSocketSession.class);
        private final List<String> frames = new CopyOnWriteArrayList<>();
        private boolean open = true;

        FakeSocket(UUID userId) throws Exception {
            Map<String, Object> attributes = new HashMap<>();
            attributes.put(ChatWebSocketHandler.USER_ID_ATTRIBUTE, userId);
            when(session.getId()).thenReturn(UUID.randomUUID().toString());
            when(session.getAttributes()).thenReturn(attributes);
            when(session.isOpen()).thenAnswer(call -> open);
            org.mockito.Mockito.doAnswer(call -> {
                WebSocketMessage<?> message = call.getArgument(0);
                frames.add(((TextMessage) message).getPayload());
                return null;
            }).when(session).sendMessage(any());
        }

        void send(String frame) throws Exception {
            socketHandler.handleMessage(session, new TextMessage(frame));
        }

        JsonNode frame(int index) {
            return json.readTree(frames.get(index));
        }

        JsonNode awaitFrame(int index) {
            await().atMost(WAIT).until(() -> frames.size() > index);
            return frame(index);
        }

        void close() throws Exception {
            if (open) {
                open = false;
                socketHandler.afterConnectionClosed(session, CloseStatus.NORMAL);
            }
        }
    }
}
