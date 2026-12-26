package com.circleup.chat.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.assertj.core.api.Assertions.within;
import static org.awaitility.Awaitility.await;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.chat.exception.ChatException;
import com.circleup.chat.grpc.client.GroupServiceClient;
import com.circleup.chat.live.ChatWebSocketHandler;
import com.circleup.chat.messages.MessageDto;
import com.circleup.chat.messages.MessageSearchResponse;
import com.circleup.chat.messages.MessageService;
import com.circleup.chat.messages.MessageType;
import com.circleup.chat.messages.PinDuration;
import com.circleup.chat.messages.ReactionDto;
import com.circleup.chat.messages.SendResult;
import com.circleup.chat.presence.ChatPrivacyController;
import com.circleup.chat.presence.ChatPrivacyController.Audience;
import com.circleup.chat.presence.ChatPrivacyController.ChatPrivacy;
import com.circleup.chat.presence.OnlineUsers;
import com.circleup.chat.presence.OnlineUsers.UserPresence;
import com.circleup.chat.presence.PresenceController;
import com.circleup.chat.reactions.ReactionService;
import com.circleup.chat.reads.ChatReadService;
import com.circleup.chat.reads.ChatReadsResponse.MemberRead;
import com.circleup.common.security.CurrentUser;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataIntegrityViolationException;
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
 * The chat features that have a flag in {@code config/feature-flags.env}, against real PostgreSQL
 * and Redis with every flag on.
 */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.NONE,
        properties = {"circleup.chat.group-service.enabled=false", "circleup.grpc.enabled=false"})
@Testcontainers(disabledWithoutDocker = true)
class ChatFeaturesIntegrationTest {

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
    private ReactionService reactionService;
    @Autowired
    private OnlineUsers onlineUsers;
    @Autowired
    private PresenceController presenceController;
    @Autowired
    private ChatPrivacyController privacyController;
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
        jdbc.update("DELETE FROM last_seen_hidden");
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
        when(groupServiceClient.groupName(any())).thenReturn(Optional.of("Goa trip"));
    }

    @AfterEach
    void closeSockets() throws Exception {
        for (FakeSocket socket : sockets) {
            socket.close();
        }
    }

    @Test
    void aCardIsStoredOnceReachesOpenChatsAndActsLikeAMessage() throws Exception {
        UUID expense = UUID.randomUUID();
        FakeSocket ravi = open(RAVI);

        MessageDto card = postCard(MessageType.EXPENSE, expense, "Expense: Dinner").message();
        SendResult again = postCard(MessageType.EXPENSE, expense, "Expense: Dinner");
        // The same ID in another service is another thing.
        postCard(MessageType.EVENT, expense, "Event: Trek");

        assertThat(again.created()).isFalse();
        assertThat(again.message().messageId()).isEqualTo(card.messageId());
        await().atMost(WAIT).until(() -> ravi.ofType("MESSAGE").size() == 2);
        JsonNode live = ravi.ofType("MESSAGE").getFirst().path("message");
        assertThat(live.path("type").asString()).isEqualTo("EXPENSE");
        assertThat(live.path("referenceId").asString()).isEqualTo(expense.toString());
        assertThat(messageService.history(RAVI.userId(), GROUP, null, null).items())
                .extracting(MessageDto::type).containsExactly(MessageType.EXPENSE, MessageType.EVENT);

        MessageDto reply = messageService.send(RAVI, GROUP, "I paid", null, card.messageId()).message();
        assertThat(reply.replyTo().body()).isEqualTo("Expense: Dinner");
        MessageDto deleted = messageService.delete(ASHA.userId(), GROUP, card.messageId());
        assertThat(deleted.referenceId()).isNull();
        assertThat(postCard(MessageType.EXPENSE, expense, "Expense: Dinner").message().deleted()).isTrue();
    }

    @Test
    void theDatabaseKeepsReferencesToCardsAndSendersToMembers() {
        String insert = "INSERT INTO messages (group_id, sender_id, type, body, reference_id) VALUES (?, ?, ?, 'x', ?)";
        UUID user = ASHA.userId();
        for (MessageType type : MessageType.values()) {
            if (type == MessageType.CALL) {
                assertThatThrownBy(() -> jdbc.update(insert, GROUP, user, "CALL", UUID.randomUUID()))
                        .isInstanceOf(DataIntegrityViolationException.class); // How it went is missing.
                continue;
            }
            UUID sender = type == MessageType.SYSTEM ? null : user;
            jdbc.update(insert, GROUP, sender, type.name(), type.isCard() ? UUID.randomUUID() : null);
            assertThatThrownBy(() -> jdbc.update(insert, GROUP, sender, type.name(),
                    type.isCard() ? null : UUID.randomUUID())).isInstanceOf(DataIntegrityViolationException.class);
            assertThatThrownBy(() -> jdbc.update(insert, GROUP, sender == null ? user : null, type.name(),
                    type.isCard() ? UUID.randomUUID() : null)).isInstanceOf(DataIntegrityViolationException.class);
        }
    }

    @Test
    void theFirstMessageOfAGroupMakesItsConversationAndADirectOneStaysDirect() {
        String typeOf = "SELECT type FROM conversations WHERE id = ?";
        messageService.send(ASHA, GROUP, "one", null);
        messageService.send(ASHA, GROUP, "two", null);
        assertThat(jdbc.queryForList(typeOf, String.class, GROUP)).containsExactly("GROUP");

        UUID direct = UUID.randomUUID();
        jdbc.update("INSERT INTO conversations (id, type) VALUES (?, 'DIRECT')", direct);
        when(groupServiceClient.isMember(direct, ASHA.userId())).thenReturn(true);
        messageService.send(ASHA, direct, "hi", null);
        assertThat(jdbc.queryForList(typeOf, String.class, direct)).containsExactly("DIRECT");
    }

    private SendResult postCard(MessageType type, UUID referenceId, String preview) {
        return messageService.postCard(ASHA.userId(), null, "IN-KL", GROUP, type, referenceId, preview);
    }

    @Test
    void readsListTheOtherCurrentMembersAndHowFarTheyRead() {
        MessageDto one = messageService.send(ASHA, GROUP, "one", null).message();
        messageService.send(ASHA, GROUP, "two", null);
        readService.markRead(RAVI.userId(), GROUP, one.messageId());
        // Someone who has left still has a position, but is not waited for.
        jdbc.update("INSERT INTO chat_reads (group_id, user_id, last_read_at) VALUES (?, ?, now())", GROUP, OUTSIDER);

        assertThat(readService.reads(ASHA.userId(), GROUP).members()).containsExactly(
                new MemberRead(RAVI.userId(), one.createdAt()), new MemberRead(MEERA.userId(), null));
        ChatException refused = catchThrowableOfType(ChatException.class, () -> readService.reads(OUTSIDER, GROUP));
        assertThat(refused.getReason()).isEqualTo(ChatException.Reason.FORBIDDEN);
    }

    @Test
    void readingFurtherReachesTheOpenChatsOnceAndNeverGoesBack() throws Exception {
        MessageDto one = messageService.send(ASHA, GROUP, "one", null).message();
        MessageDto two = messageService.send(ASHA, GROUP, "two", null).message();
        FakeSocket asha = open(ASHA);

        readService.markRead(RAVI.userId(), GROUP, two.messageId());
        readService.markRead(RAVI.userId(), GROUP, one.messageId());
        readService.markRead(MEERA.userId(), GROUP, one.messageId());

        await().atMost(WAIT).until(() -> asha.ofType("READ").size() == 2);
        JsonNode ravi = asha.ofType("READ").getFirst();
        assertThat(ravi.path("userId").asString()).isEqualTo(RAVI.userId().toString());
        assertThat(ravi.path("lastReadAt").asString()).isEqualTo(two.createdAt().toString());
        assertThat(ravi.has("message")).isFalse();
        assertThat(asha.ofType("READ").getLast().path("userId").asString()).isEqualTo(MEERA.userId().toString());
    }

    @Test
    void typingReachesTheOthersWithTheChatOpenAndNotTheWriterOrAnOutsider() throws Exception {
        FakeSocket asha = open(ASHA);
        FakeSocket ravi = open(RAVI);
        FakeSocket outsider = connect(OUTSIDER);
        String typing = "{\"type\":\"TYPING\",\"groupId\":\"" + GROUP + "\"}";

        outsider.send(typing);
        ravi.send(typing);
        ravi.send(typing);

        await().atMost(WAIT).until(() -> !asha.ofType("TYPING").isEmpty());
        // A message sent afterwards arrives after any TYPING still on its way.
        messageService.send(RAVI, GROUP, "done", null);
        await().atMost(WAIT).until(() -> !asha.ofType("MESSAGE").isEmpty() && !ravi.ofType("MESSAGE").isEmpty());
        assertThat(asha.ofType("TYPING")).singleElement().satisfies(event ->
                assertThat(event.path("userId").asString()).isEqualTo(RAVI.userId().toString()));
        assertThat(ravi.ofType("TYPING")).isEmpty();
        assertThat(outsider.frames).isEmpty();
    }

    @Test
    void aUserIsOnlineWhileAnyConnectionIsOpenAndLastSeenAfterwards() throws Exception {
        FakeSocket phone = connect(RAVI.userId());
        FakeSocket laptop = connect(RAVI.userId());
        phone.close();
        List<UserPresence> before = onlineUsers.of(List.of(RAVI.userId(), MEERA.userId()));
        assertThat(before.getFirst().online()).isTrue();
        assertThat(before.getLast()).isEqualTo(new UserPresence(MEERA.userId(), false, null, false));

        laptop.close();
        UserPresence after = onlineUsers.of(List.of(RAVI.userId())).getFirst();
        assertThat(after.online()).isFalse();
        assertThat(after.lastSeenAt()).isCloseTo(Instant.now(), within(10, ChronoUnit.SECONDS));
    }

    @Test
    void whoeverHidesLastSeenIsHiddenFromTheOthersButNotFromThemselves() throws Exception {
        connect(RAVI.userId());
        connect(ASHA.userId());
        assertThat(privacyController.get(RAVI).lastSeen()).isEqualTo(Audience.EVERYONE);
        assertThat(presenceOf(RAVI, ASHA).online()).isTrue();

        privacyController.put(RAVI, new ChatPrivacy(Audience.NOBODY));
        privacyController.put(RAVI, new ChatPrivacy(Audience.NOBODY));

        assertThat(privacyController.get(RAVI).lastSeen()).isEqualTo(Audience.NOBODY);
        assertThat(presenceOf(RAVI, ASHA)).isEqualTo(new UserPresence(RAVI.userId(), false, null, true));
        assertThat(presenceOf(RAVI, RAVI).online()).isTrue();
        assertThat(presenceOf(RAVI, RAVI).hidden()).isFalse();
        assertThat(presenceOf(ASHA, RAVI).online()).isTrue();

        privacyController.put(RAVI, new ChatPrivacy(Audience.EVERYONE));
        assertThat(presenceOf(RAVI, ASHA).online()).isTrue();
    }

    private UserPresence presenceOf(CurrentUser member, CurrentUser asking) {
        return presenceController.presence(asking, GROUP).members().stream()
                .filter(entry -> entry.userId().equals(member.userId())).findFirst().orElseThrow();
    }

    @Test
    void beingOnlineWithoutTheChatOpenStillGetsYouNotified() throws Exception {
        connect(RAVI.userId());
        messageService.send(ASHA, GROUP, "anyone?", null);
        verify(groupServiceClient, timeout(WAIT.toMillis())).notifyGroup(eq(GROUP), anyString(), anyString(),
                eq("anyone?"), argThat(excluded -> !excluded.contains(RAVI.userId())), anyMap());
    }

    @Test
    void aReplyQuotesTheMessageLiveAndInTheHistoryAsItIsNow() throws Exception {
        MessageDto question = messageService.send(ASHA, GROUP, "Who drives? " + "x".repeat(300), null).message();
        FakeSocket asha = open(ASHA);

        MessageDto answer = messageService.send(RAVI, GROUP, "Me", null, question.messageId()).message();

        assertThat(answer.replyTo().senderId()).isEqualTo(ASHA.userId());
        assertThat(answer.replyTo().body()).startsWith("Who drives?").hasSize(200);
        await().atMost(WAIT).until(() -> !asha.ofType("MESSAGE").isEmpty());
        assertThat(asha.ofType("MESSAGE").getLast().path("message").path("replyTo").path("messageId").asString())
                .isEqualTo(question.messageId().toString());

        messageService.delete(ASHA.userId(), GROUP, question.messageId());
        MessageDto later = messageService.history(RAVI.userId(), GROUP, null, 1).items().getFirst();
        assertThat(later.replyTo().deleted()).isTrue();
        assertThat(later.replyTo().body()).isNull();
    }

    @Test
    void onlyAMembersMessageOfThisGroupThatIsStillThereCanBeAnswered() {
        UUID otherGroup = UUID.randomUUID();
        when(groupServiceClient.isMember(otherGroup, ASHA.userId())).thenReturn(true);
        MessageDto elsewhere = messageService.send(ASHA, otherGroup, "secret", null).message();
        MessageDto system = messageService.postSystemMessage(GROUP, "Video call started");
        MessageDto gone = messageService.send(ASHA, GROUP, "oops", null).message();
        messageService.delete(ASHA.userId(), GROUP, gone.messageId());

        for (MessageDto target : List.of(elsewhere, system, gone)) {
            ChatException refused = catchThrowableOfType(ChatException.class,
                    () -> messageService.send(RAVI, GROUP, "re", null, target.messageId()));
            assertThat(refused.getReason()).isEqualTo(ChatException.Reason.BAD_REQUEST);
        }
    }

    @Test
    void aMemberHasOneReactionPerMessageAndEveryChangeGoesLiveOnce() throws Exception {
        MessageDto message = messageService.send(ASHA, GROUP, "We got the villa!", null).message();
        FakeSocket asha = open(ASHA);

        reactionService.react(RAVI, GROUP, message.messageId(), "👍");
        reactionService.react(RAVI, GROUP, message.messageId(), "👍");
        reactionService.react(MEERA, GROUP, message.messageId(), "🎉");
        reactionService.react(RAVI, GROUP, message.messageId(), "🎉");

        assertThat(reactionsOf(message)).containsExactly(
                new ReactionDto("🎉", List.of(MEERA.userId(), RAVI.userId())));
        reactionService.remove(MEERA, GROUP, message.messageId());
        reactionService.remove(MEERA, GROUP, message.messageId());
        assertThat(reactionsOf(message)).containsExactly(new ReactionDto("🎉", List.of(RAVI.userId())));

        await().atMost(WAIT).until(() -> asha.ofType("REACTION").size() == 4);
        JsonNode removed = asha.ofType("REACTION").getLast();
        assertThat(removed.path("messageId").asString()).isEqualTo(message.messageId().toString());
        assertThat(removed.path("userId").asString()).isEqualTo(MEERA.userId().toString());
        assertThat(removed.has("emoji")).isFalse();
        // Not a message: nothing new to read.
        assertThat(readService.unread(ASHA.userId(), GROUP).unreadCount()).isZero();
    }

    @Test
    void reactionsAreRefusedForOutsidersOtherEmojiAndMessagesThatCannotHaveThem() {
        MessageDto message = messageService.send(ASHA, GROUP, "hi", null).message();
        MessageDto system = messageService.postSystemMessage(GROUP, "Video call started");
        CurrentUser outsider = new CurrentUser(OUTSIDER, "USER", "IN-KL");

        assertThat(reasonOf(() -> reactionService.react(outsider, GROUP, message.messageId(), "👍")))
                .isEqualTo(ChatException.Reason.FORBIDDEN);
        assertThat(reasonOf(() -> reactionService.react(RAVI, GROUP, message.messageId(), "rude words")))
                .isEqualTo(ChatException.Reason.BAD_REQUEST);
        assertThat(reasonOf(() -> reactionService.react(RAVI, GROUP, message.messageId(), null)))
                .isEqualTo(ChatException.Reason.BAD_REQUEST);
        assertThat(reasonOf(() -> reactionService.react(RAVI, GROUP, system.messageId(), "👍")))
                .isEqualTo(ChatException.Reason.NOT_FOUND);

        reactionService.react(RAVI, GROUP, message.messageId(), "👍");
        messageService.delete(ASHA.userId(), GROUP, message.messageId());
        assertThat(messageService.history(RAVI.userId(), GROUP, null, null).items())
                .allSatisfy(item -> assertThat(item.reactions()).isNull());
    }

    private List<ReactionDto> reactionsOf(MessageDto message) {
        return messageService.history(ASHA.userId(), GROUP, null, null).items().stream()
                .filter(item -> item.messageId().equals(message.messageId()))
                .findFirst().orElseThrow().reactions();
    }

    @Test
    void aPinEndsByItselfOnceAndOneForAlwaysStays() throws Exception {
        when(groupServiceClient.memberRole(GROUP, ASHA.userId())).thenReturn(Optional.of("OWNER"));
        MessageDto stays = messageService.send(ASHA, GROUP, "House rules", null).message();
        MessageDto ends = messageService.send(ASHA, GROUP, "Bus at 6:30", null).message();
        messageService.pin(ASHA, GROUP, stays.messageId(), PinDuration.ALWAYS);
        MessageDto pinned = messageService.pin(ASHA, GROUP, ends.messageId(), PinDuration.DAY);
        assertThat(pinned.pinnedUntil()).isEqualTo(pinned.pinnedAt().plus(1, ChronoUnit.DAYS));
        assertThat(messageService.expirePins()).isZero();
        FakeSocket ravi = open(RAVI);

        jdbc.update("UPDATE messages SET pinned_until = now() - interval '1 second' WHERE id = ?", ends.messageId());
        // Over is over, also before the job has run.
        assertThat(messageService.pinned(RAVI.userId(), GROUP))
                .extracting(MessageDto::messageId).containsExactly(stays.messageId());
        assertThat(messageService.expirePins()).isEqualTo(1);
        assertThat(messageService.expirePins()).isZero();

        await().atMost(WAIT).until(() -> !ravi.ofType("MESSAGE_UNPINNED").isEmpty());
        assertThat(ravi.ofType("MESSAGE_UNPINNED")).singleElement().satisfies(event -> {
            assertThat(event.path("message").path("messageId").asString()).isEqualTo(ends.messageId().toString());
            assertThat(event.path("message").has("pinnedAt")).isFalse();
        });
        assertThat(messageService.pinned(RAVI.userId(), GROUP)).hasSize(1);
    }

    private static ChatException.Reason reasonOf(Runnable call) {
        return catchThrowableOfType(ChatException.class, call::run).getReason();
    }

    @Test
    void searchFindsTextInTheWholeHistoryPageByPage() {
        UUID otherGroup = UUID.randomUUID();
        when(groupServiceClient.isMember(otherGroup, ASHA.userId())).thenReturn(true);
        messageService.send(ASHA, otherGroup, "ferry elsewhere", null);
        MessageDto first = messageService.send(ASHA, GROUP, "The FERRY leaves at 6", null).message();
        MessageDto second = messageService.send(RAVI, GROUP, "ferry tickets are 50% off", null).message();
        messageService.send(RAVI, GROUP, "ticket no 500", null);
        MessageDto gone = messageService.send(ASHA, GROUP, "ferry cancelled", null).message();
        messageService.delete(ASHA.userId(), GROUP, gone.messageId());
        messageService.postSystemMessage(GROUP, "ferry call started");

        MessageSearchResponse newest = messageService.search(MEERA.userId(), GROUP, " Ferry ", null, 1);
        assertThat(newest.items()).extracting(MessageDto::messageId).containsExactly(second.messageId());
        assertThat(newest.hasMore()).isTrue();
        MessageSearchResponse older = messageService.search(MEERA.userId(), GROUP, "ferry", newest.nextBefore(), 1);
        assertThat(older.items()).extracting(MessageDto::messageId).containsExactly(first.messageId());
        assertThat(older.hasMore()).isFalse();
        assertThat(older.nextBefore()).isNull();

        // % and _ are text to find, not wildcards.
        assertThat(messageService.search(MEERA.userId(), GROUP, "50%", null, null).items())
                .extracting(MessageDto::messageId).containsExactly(second.messageId());
        assertThat(messageService.search(MEERA.userId(), GROUP, "f_rry", null, null).items()).isEmpty();
    }

    @Test
    void searchIsForMembersAndNeedsAUsableQuery() {
        assertThat(reasonOf(() -> messageService.search(OUTSIDER, GROUP, "ferry", null, null)))
                .isEqualTo(ChatException.Reason.FORBIDDEN);
        for (String query : new String[]{null, "  ", "x".repeat(101)}) {
            assertThat(reasonOf(() -> messageService.search(ASHA.userId(), GROUP, query, null, null)))
                    .isEqualTo(ChatException.Reason.BAD_REQUEST);
        }
    }

    /** A member's socket with the group's chat open. */
    private FakeSocket open(CurrentUser member) throws Exception {
        FakeSocket socket = connect(member.userId());
        socket.send("{\"type\":\"SUBSCRIBE\",\"groupId\":\"" + GROUP + "\"}");
        return socket;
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
            doAnswer(call -> {
                WebSocketMessage<?> message = call.getArgument(0);
                frames.add(((TextMessage) message).getPayload());
                return null;
            }).when(session).sendMessage(any());
        }

        void send(String frame) throws Exception {
            socketHandler.handleMessage(session, new TextMessage(frame));
        }

        List<JsonNode> ofType(String type) {
            return frames.stream().map(json::readTree).filter(f -> type.equals(f.path("type").asString())).toList();
        }

        void close() throws Exception {
            if (open) {
                open = false;
                socketHandler.afterConnectionClosed(session, CloseStatus.NORMAL);
            }
        }
    }
}
