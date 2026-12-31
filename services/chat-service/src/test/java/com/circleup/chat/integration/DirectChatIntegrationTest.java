package com.circleup.chat.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.Mockito.when;

import com.circleup.chat.direct.DirectChatDto;
import com.circleup.chat.direct.DirectChatService;
import com.circleup.chat.direct.DirectConversation;
import com.circleup.chat.direct.DirectConversationStore;
import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import com.circleup.chat.grpc.client.GroupServiceClient;
import com.circleup.chat.grpc.client.GroupServiceClient.DirectContact;
import com.circleup.chat.messages.AttachmentRequest;
import com.circleup.chat.messages.CallInfo;
import com.circleup.chat.messages.MessageDto;
import com.circleup.chat.messages.MessageSearchResponse;
import com.circleup.chat.messages.MessageService;
import com.circleup.chat.messages.MessageType;
import com.circleup.chat.messages.PinDuration;
import com.circleup.chat.polls.CreatePollRequest;
import com.circleup.chat.polls.PollService;
import com.circleup.chat.polls.VotePollRequest;
import com.circleup.chat.reactions.ReactionService;
import com.circleup.chat.reads.ChatReadService;
import com.circleup.chat.rules.ChatRuleService;
import com.circleup.chat.rules.UpdateChatRulesRequest;
import com.circleup.common.security.CurrentUser;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.NONE,
        properties = {"circleup.chat.group-service.enabled=false", "circleup.grpc.enabled=false"})
@Testcontainers(disabledWithoutDocker = true)
class DirectChatIntegrationTest {

    // Deliberately includes high-bit (0xf...) UUID to verify unsigned comparison against PostgreSQL uuid < uuid.
    private static final UUID ASHA_ID = UUID.fromString("f1111111-1111-4111-8111-111111111111");
    private static final UUID RAVI_ID = UUID.fromString("12222222-2222-4222-8222-222222222222");
    private static final UUID OUTSIDER_ID = UUID.fromString("83333333-3333-4333-8333-333333333333");
    private static final UUID GROUP_ID = UUID.randomUUID();
    private static final UUID ADMIN_ID = UUID.randomUUID();

    private static final DirectContact ALLOWED = new DirectContact(true, false);
    private static final DirectContact NOT_ALLOWED = new DirectContact(false, false);
    private static final DirectContact BLOCKED = new DirectContact(false, true);

    private static final CurrentUser ASHA = new CurrentUser(ASHA_ID, "USER", "IN-KL", "org-1");
    private static final CurrentUser RAVI = new CurrentUser(RAVI_ID, "USER", "IN-KL", "org-1");
    private static final CurrentUser OUTSIDER = new CurrentUser(OUTSIDER_ID, "USER", "IN-KL", "org-1");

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
    private DirectChatService directChatService;
    @Autowired
    private DirectConversationStore store;
    @Autowired
    private MessageService messageService;
    @Autowired
    private PollService pollService;
    @Autowired
    private ReactionService reactionService;
    @Autowired
    private ChatReadService readService;
    @Autowired
    private ChatRuleService ruleService;
    @Autowired
    private JdbcTemplate jdbc;
    @Autowired
    private StringRedisTemplate redis;

    @BeforeEach
    void reset() {
        jdbc.update("DELETE FROM direct_conversations");
        jdbc.update("DELETE FROM chat_reads");
        jdbc.update("DELETE FROM messages");
        jdbc.update("DELETE FROM conversations");
        jdbc.update("DELETE FROM audit_log");
        jdbc.update("DELETE FROM rules WHERE scope <> 'GLOBAL'");
        jdbc.update("UPDATE rules SET chat_enabled = TRUE, max_message_length = 2000, "
                + "max_messages_per_minute = 30, direct_messages_enabled = TRUE, updated_by = NULL");
        redis.execute((RedisCallback<Void>) connection -> {
            connection.serverCommands().flushDb();
            return null;
        });

        when(groupServiceClient.canDirectMessage(ASHA_ID, RAVI_ID)).thenReturn(ALLOWED);
        when(groupServiceClient.canDirectMessage(RAVI_ID, ASHA_ID)).thenReturn(ALLOWED);
        when(groupServiceClient.isMember(GROUP_ID, ASHA_ID)).thenReturn(true);
        when(groupServiceClient.isMember(GROUP_ID, RAVI_ID)).thenReturn(true);
    }

    @Test
    void concurrentOpensReuseSameDirectConversationWithUnsignedOrdering() throws Exception {
        Callable<DirectChatDto> openA = () -> directChatService.openOrCreate(ASHA, RAVI_ID);
        Callable<DirectChatDto> openR = () -> directChatService.openOrCreate(RAVI, ASHA_ID);

        List<DirectChatDto> results;
        try (ExecutorService pool = Executors.newFixedThreadPool(4)) {
            List<Future<DirectChatDto>> futures = pool.invokeAll(List.of(openA, openR, openA, openR));
            results = futures.stream().map(f -> {
                try {
                    return f.get();
                } catch (Exception ex) {
                    throw new RuntimeException(ex);
                }
            }).toList();
        }

        UUID convId = results.getFirst().conversationId();
        assertThat(results).extracting(DirectChatDto::conversationId).containsOnly(convId);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM direct_conversations", Integer.class)).isOne();
        assertThat(jdbc.queryForObject("SELECT type FROM conversations WHERE id = ?", String.class, convId))
                .isEqualTo("DIRECT");

        DirectConversationStore.Pair pair = DirectConversationStore.canonicalPair(ASHA_ID, RAVI_ID);
        assertThat(pair.low()).isEqualTo(RAVI_ID);
        assertThat(pair.high()).isEqualTo(ASHA_ID);
    }

    @Test
    void supportsMessagesRepliesEditsPinsReactionsReadsAndPollsAndCards() {
        DirectChatDto dm = directChatService.openOrCreate(ASHA, RAVI_ID);
        UUID convId = dm.conversationId();

        MessageDto first = messageService.send(ASHA, convId, "Hello Ravi", null).message();
        MessageDto edited = messageService.edit(ASHA, convId, first.messageId(), "Hello Ravi!");
        assertThat(edited.editedAt()).isNotNull();

        // Both participants can pin/unpin in a DM; outsiders get 403.
        MessageDto pinned = messageService.pin(RAVI, convId, first.messageId(), PinDuration.ALWAYS);
        assertThat(pinned.pinnedAt()).isNotNull();
        assertThat(messageService.pinned(ASHA_ID, convId)).hasSize(1);
        messageService.unpin(RAVI, convId, first.messageId());

        MessageDto reply = messageService.send(RAVI, convId, "Hey Asha!", null, first.messageId()).message();
        assertThat(reply.replyTo().messageId()).isEqualTo(first.messageId());
        reactionService.react(ASHA, convId, reply.messageId(), "👍");
        assertThat(readService.unread(ASHA_ID, convId).unreadCount()).isOne();
        readService.markRead(ASHA_ID, convId, reply.messageId());
        assertThat(readService.unread(ASHA_ID, convId).unreadCount()).isZero();

        // Non-participant is forbidden across read & write.
        assertThat(catchThrowableOfType(ChatException.class,
                () -> messageService.history(OUTSIDER_ID, convId, null, null)).getReason()).isEqualTo(Reason.FORBIDDEN);
        assertThat(catchThrowableOfType(ChatException.class,
                () -> messageService.send(OUTSIDER, convId, "intrude", null)).getReason()).isEqualTo(Reason.FORBIDDEN);

        MessageDto poll = pollService.create(
                ASHA, convId, new CreatePollRequest("Dinner?", List.of("A", "B"), false, null)).message();
        assertThat(pollService.vote(RAVI, convId, poll.messageId(),
                new VotePollRequest(poll.poll().options().getFirst().id(), null)).totalVotes()).isOne();
        for (MessageType type : List.of(
                MessageType.EXPENSE, MessageType.EVENT, MessageType.PAYMENT, MessageType.PHOTO)) {
            assertThat(messageService.postCard(ASHA_ID, "org-1", "IN-KL", convId,
                    type, UUID.randomUUID(), "Dinner").created()).isTrue();
            assertThat(catchThrowableOfType(ChatException.class,
                    () -> messageService.postCard(OUTSIDER_ID, "org-1", "IN-KL", convId,
                            type, UUID.randomUUID(), "Dinner")).getReason()).isEqualTo(Reason.FORBIDDEN);
        }
    }

    @Test
    void keepsOneMessagePerCall() {
        UUID convId = directChatService.openOrCreate(ASHA, RAVI_ID).conversationId();
        UUID callId = UUID.randomUUID();
        CallInfo missed = new CallInfo(true, CallInfo.Outcome.MISSED, 0);
        MessageDto first = messageService.postCall(convId, ASHA_ID, callId, missed, "Missed call");
        assertThat(messageService.postCall(convId, ASHA_ID, callId, missed, "Missed call").messageId())
                .isEqualTo(first.messageId());

        MessageDto read = messageService.history(RAVI_ID, convId, null, null).items().getFirst();
        assertThat(read.type()).isEqualTo(MessageType.CALL);
        assertThat(read.senderId()).isEqualTo(ASHA_ID);
        assertThat(read.call()).isEqualTo(missed);
        assertThat(readService.unread(RAVI_ID, convId).unreadCount()).isOne();
        assertThat(messageService.delete(ASHA_ID, convId, first.messageId()).call()).isNull();
    }

    @Test
    void mutesForOnePersonOnly() {
        UUID convId = directChatService.openOrCreate(ASHA, RAVI_ID).conversationId();
        assertThat(directChatService.setMuted(ASHA, convId, true).muted()).isTrue();
        directChatService.setMuted(ASHA, convId, true);

        assertThat(directChatService.getForUser(ASHA, convId).muted()).isTrue();
        assertThat(directChatService.listForUser(ASHA)).extracting(DirectChatDto::muted).containsExactly(true);
        assertThat(directChatService.openOrCreate(RAVI, ASHA_ID).muted()).isFalse();
        assertThat(catchThrowableOfType(ChatException.class,
                () -> directChatService.setMuted(OUTSIDER, convId, true)).getReason()).isEqualTo(Reason.FORBIDDEN);

        directChatService.setMuted(ASHA, convId, false);
        assertThat(directChatService.getForUser(ASHA, convId).muted()).isFalse();
    }

    @Test
    void listsWhatWasSharedNewestFirst() {
        UUID convId = directChatService.openOrCreate(ASHA, RAVI_ID).conversationId();
        MessageDto photo1 = sendAttachment(ASHA, convId, "IMAGE", null);
        MessageDto photo2 = sendAttachment(RAVI, convId, "IMAGE", null);
        MessageDto file = sendAttachment(RAVI, convId, "FILE", null);
        sendAttachment(RAVI, convId, "VOICE", 900);
        MessageDto link = messageService.send(ASHA, convId, "Look: HTTPS://example.com/a_b", null).message();
        messageService.send(ASHA, convId, "http is a protocol", null);

        MessageSearchResponse newest = messageService.shared(ASHA_ID, convId, "media", null, 1);
        assertThat(newest.items()).extracting(MessageDto::messageId).containsExactly(photo2.messageId());
        assertThat(newest.hasMore()).isTrue();
        assertThat(messageService.shared(ASHA_ID, convId, "MEDIA", newest.nextBefore(), 1).items())
                .extracting(MessageDto::messageId).containsExactly(photo1.messageId());
        assertThat(messageService.shared(RAVI_ID, convId, "FILES", null, null).items())
                .extracting(MessageDto::messageId).containsExactly(file.messageId());
        assertThat(messageService.shared(RAVI_ID, convId, "LINKS", null, null).items())
                .extracting(MessageDto::messageId).containsExactly(link.messageId());

        messageService.delete(RAVI_ID, convId, photo2.messageId());
        assertThat(messageService.shared(ASHA_ID, convId, "MEDIA", null, null).items()).hasSize(1);
        assertThat(catchThrowableOfType(ChatException.class,
                () -> messageService.shared(OUTSIDER_ID, convId, "MEDIA", null, null)).getReason())
                .isEqualTo(Reason.FORBIDDEN);
        assertThat(catchThrowableOfType(ChatException.class,
                () -> messageService.shared(ASHA_ID, convId, "MUSIC", null, null)).getReason())
                .isEqualTo(Reason.BAD_REQUEST);
    }

    @Test
    void keepsVoiceMessagesUntilTheyAreDeleted() {
        UUID convId = directChatService.openOrCreate(ASHA, RAVI_ID).conversationId();
        MessageDto sent = sendAttachment(ASHA, convId, "VOICE", MessageService.MAX_VOICE_MS);

        MessageDto read = messageService.history(RAVI_ID, convId, null, null).items().getFirst();
        assertThat(read.type()).isEqualTo(MessageType.VOICE);
        assertThat(read.attachment().durationMs()).isEqualTo(MessageService.MAX_VOICE_MS);
        assertThat(messageService.send(RAVI, convId, "Heard it", null, sent.messageId()).message().replyTo().body())
                .isEqualTo("Voice message");
        assertThat(sendAttachment(RAVI, convId, "FILE", null).attachment().durationMs()).isNull();

        assertThat(messageService.delete(ASHA_ID, convId, sent.messageId()).attachment()).isNull();
        assertThat(jdbc.queryForObject("SELECT attachment_duration_ms FROM messages WHERE id = ?",
                Integer.class, sent.messageId())).isNull();
    }

    private MessageDto sendAttachment(CurrentUser sender, UUID conversationId, String kind, Integer durationMs) {
        return messageService.sendAttachment(sender, conversationId, null, UUID.randomUUID(), null,
                new AttachmentRequest(UUID.randomUUID(), kind, "name", "audio/webm", 100L, durationMs)).message();
    }

    @Test
    void someoneWhoOnlyAcceptsFriendsIsNotMessagedButTheChatAndTheGroupStay() {
        UUID convId = directChatService.openOrCreate(ASHA, RAVI_ID).conversationId();
        messageService.send(ASHA, convId, "Before", null);

        // Ravi now only accepts friends; Asha accepts everyone.
        when(groupServiceClient.canDirectMessage(ASHA_ID, RAVI_ID)).thenReturn(NOT_ALLOWED);
        ChatException refused = catchThrowableOfType(ChatException.class,
                () -> messageService.send(ASHA, convId, "After", null));
        assertThat(refused.getReason()).isEqualTo(Reason.FORBIDDEN);
        assertThat(refused.getCode()).isEqualTo("DM_NOT_ALLOWED");
        assertThat(messageService.history(ASHA_ID, convId, null, null).items()).hasSize(1);
        DirectChatDto readOnly = directChatService.getForUser(ASHA, convId);
        assertThat(readOnly.canSend()).isFalse();
        assertThat(readOnly.readOnlyCode()).isEqualTo("DM_NOT_ALLOWED");

        assertThat(messageService.send(RAVI, convId, "I can still write", null).created()).isTrue();
        assertThat(messageService.send(ASHA, GROUP_ID, "In the group as before", null).created()).isTrue();

        // Nor is a new conversation created.
        when(groupServiceClient.canDirectMessage(OUTSIDER_ID, RAVI_ID)).thenReturn(NOT_ALLOWED);
        assertThat(catchThrowableOfType(ChatException.class,
                () -> directChatService.openOrCreate(OUTSIDER, RAVI_ID)).getCode()).isEqualTo("DM_NOT_ALLOWED");
        assertThat(store.findByPair(OUTSIDER_ID, RAVI_ID)).isEmpty();
    }

    @Test
    void blockingLeavesHistoryReadableWhileBlockingWritesInBothDirectionsAndRespectsRule() {
        DirectChatDto dm = directChatService.openOrCreate(ASHA, RAVI_ID);
        UUID convId = dm.conversationId();
        MessageDto m = messageService.send(ASHA, convId, "Before block", null).message();
        UUID srcMsgInGroup = messageService.send(RAVI, GROUP_ID, "Forward test", null).message().messageId();

        when(groupServiceClient.canDirectMessage(ASHA_ID, RAVI_ID)).thenReturn(BLOCKED);
        when(groupServiceClient.canDirectMessage(RAVI_ID, ASHA_ID)).thenReturn(BLOCKED);

        // History remains readable and reopening returns canSend=false.
        assertThat(messageService.history(RAVI_ID, convId, null, null).items()).hasSize(1);
        assertThat(directChatService.openOrCreate(RAVI, ASHA_ID).canSend()).isFalse();

        // Neither participant can send, edit, pin, react, or forward into the blocked DM.
        assertThat(catchThrowableOfType(ChatException.class,
                () -> messageService.send(ASHA, convId, "blocked", null)).getReason()).isEqualTo(Reason.FORBIDDEN);
        assertThat(catchThrowableOfType(ChatException.class,
                () -> messageService.send(RAVI, convId, "blocked too", null)).getReason()).isEqualTo(Reason.FORBIDDEN);
        for (String kind : List.of("IMAGE", "FILE", "VOICE")) {
            assertThat(catchThrowableOfType(ChatException.class,
                    () -> sendAttachment(RAVI, convId, kind, 1_000)).getReason()).isEqualTo(Reason.FORBIDDEN);
        }
        assertThat(catchThrowableOfType(ChatException.class,
                () -> messageService.postCard(ASHA_ID, "org-1", "IN-KL", convId,
                        MessageType.EXPENSE, UUID.randomUUID(), "Dinner")).getReason()).isEqualTo(Reason.FORBIDDEN);
        assertThat(catchThrowableOfType(ChatException.class,
                () -> pollService.create(ASHA, convId, new CreatePollRequest("Dinner?", List.of("A", "B"), false, null)))
                .getReason()).isEqualTo(Reason.FORBIDDEN);
        assertThat(catchThrowableOfType(ChatException.class,
                () -> messageService.edit(ASHA, convId, m.messageId(), "nope")).getReason()).isEqualTo(Reason.FORBIDDEN);
        assertThat(catchThrowableOfType(ChatException.class,
                () -> messageService.pin(ASHA, convId, m.messageId(), PinDuration.ALWAYS)).getReason()).isEqualTo(Reason.FORBIDDEN);
        assertThat(catchThrowableOfType(ChatException.class,
                () -> reactionService.react(RAVI, convId, m.messageId(), "👍")).getReason()).isEqualTo(Reason.FORBIDDEN);
        assertThat(catchThrowableOfType(ChatException.class,
                () -> messageService.forward(RAVI, GROUP_ID, srcMsgInGroup, convId)).getReason()).isEqualTo(Reason.FORBIDDEN);

        // Unblocked, but directMessagesEnabled=false blocks only DMs while group chat continues.
        when(groupServiceClient.canDirectMessage(ASHA_ID, RAVI_ID)).thenReturn(ALLOWED);
        ruleService.updateRules(ADMIN_ID, "ORG", "org-1", new UpdateChatRulesRequest(null, null, null, false));

        assertThat(catchThrowableOfType(ChatException.class,
                () -> messageService.send(ASHA, convId, "rule off", null)).getReason()).isEqualTo(Reason.FORBIDDEN);
        assertThat(messageService.send(ASHA, GROUP_ID, "group ok", null).created()).isTrue();
    }
}
