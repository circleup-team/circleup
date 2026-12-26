package com.circleup.chat.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;

import com.circleup.chat.audit.AuditLogEntity;
import com.circleup.chat.audit.AuditLogRepository;
import com.circleup.chat.exception.ChatException;
import com.circleup.chat.grpc.client.GroupServiceClient;
import com.circleup.chat.messages.MessageDto;
import com.circleup.chat.messages.MessageHistoryResponse;
import com.circleup.chat.messages.MessageService;
import com.circleup.chat.messages.SendResult;
import com.circleup.chat.rules.ChatRuleDto;
import com.circleup.chat.rules.ChatRuleService;
import com.circleup.chat.rules.EffectiveChatRules;
import com.circleup.chat.rules.UpdateChatRulesRequest;
import com.circleup.common.rules.RuleScope;
import com.circleup.common.security.CurrentUser;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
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
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

/**
 * The V1 migration, the rules and sending and reading messages against real PostgreSQL and Redis.
 * That the context starts also shows the JPA entities match the migrated tables
 * ({@code ddl-auto: validate}).
 */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.NONE,
        properties = {"circleup.chat.group-service.enabled=false", "circleup.grpc.enabled=false"})
@Testcontainers(disabledWithoutDocker = true)
class ChatIntegrationTest {

    private static final EffectiveChatRules DEFAULTS = new EffectiveChatRules(true, 2000, 30);
    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID ADMIN = UUID.randomUUID();
    private static final CurrentUser ASHA = new CurrentUser(UUID.randomUUID(), "USER", "IN-KL", "org-1");
    private static final CurrentUser RAVI = new CurrentUser(UUID.randomUUID(), "USER", "IN-TN");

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
    private ChatRuleService ruleService;
    @Autowired
    private AuditLogRepository auditLogRepository;
    @Autowired
    private Flyway flyway;
    @Autowired
    private JdbcTemplate jdbc;
    @Autowired
    private StringRedisTemplate redis;

    @BeforeEach
    void reset() {
        jdbc.update("DELETE FROM chat_reads");
        jdbc.update("DELETE FROM messages");
        jdbc.update("DELETE FROM audit_log");
        jdbc.update("DELETE FROM rules WHERE scope <> 'GLOBAL'");
        jdbc.update("UPDATE rules SET chat_enabled = TRUE, max_message_length = 2000, "
                + "max_messages_per_minute = 30, direct_messages_enabled = TRUE, updated_by = NULL");
        redis.execute((RedisCallback<Void>) connection -> {
            connection.serverCommands().flushDb();
            return null;
        });
        when(groupServiceClient.isMember(any(), any())).thenReturn(false);
        when(groupServiceClient.isMember(eq(GROUP), eq(ASHA.userId()))).thenReturn(true);
        when(groupServiceClient.isMember(eq(GROUP), eq(RAVI.userId()))).thenReturn(true);
    }

    @Test
    void migrationSeedsTheGlobalDefaults() {
        assertThat(flyway.migrate().migrationsExecuted).isZero();

        List<ChatRuleDto> rules = ruleService.listRules().items();
        assertThat(rules).hasSize(1);
        assertThat(rules.getFirst().scope()).isEqualTo(RuleScope.GLOBAL);
        assertThat(ruleService.getEffectiveRules(null, "IN-KL")).isEqualTo(DEFAULTS);
    }

    @Test

    @Tag("TC-CHAT-02")
    void orgWinsOverRegionAndRegionOverGlobalAndEveryChangeIsAudited() {
        ruleService.updateRules(ADMIN, "REGION", "IN-KL", new UpdateChatRulesRequest(null, 500, 5));
        ruleService.updateRules(ADMIN, "ORG", "org-1", new UpdateChatRulesRequest(null, 100, null));

        assertThat(ruleService.getEffectiveRules("org-1", "IN-KL")).isEqualTo(new EffectiveChatRules(true, 100, 5));
        assertThat(ruleService.getEffectiveRules(null, "IN-KL")).isEqualTo(new EffectiveChatRules(true, 500, 5));
        assertThat(ruleService.getEffectiveRules(null, "IN-TN")).isEqualTo(DEFAULTS);

        List<AuditLogEntity> audit = auditLogRepository.findByTargetScopeAndTargetScopeIdOrderByCreatedAtDesc(
                "REGION", "IN-KL");
        assertThat(audit).singleElement().satisfies(entry -> {
            assertThat(entry.getAction()).isEqualTo(ChatRuleService.ACTION_RULES_UPDATED);
            assertThat(entry.getActorId()).isEqualTo(ADMIN);
            assertThat(entry.getOldValue()).isNull();
            assertThat(entry.getNewValue()).contains("\"maxMessageLength\":500");
        });
    }

    @Test
    void theDatabaseRefusesAnIncompleteGlobalRow() {
        assertThatThrownBy(() -> jdbc.update("UPDATE rules SET chat_enabled = NULL WHERE scope = 'GLOBAL'"))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> ruleService.updateRules(ADMIN, "GLOBAL", "GLOBAL",
                new UpdateChatRulesRequest(false, null, null)))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test

    @Tag("TC-CHAT-01")
    void membersSendAndReadTheHistoryPageByPage() {
        List<UUID> sent = new ArrayList<>();
        for (int i = 1; i <= 7; i++) {
            CurrentUser sender = i % 2 == 0 ? RAVI : ASHA;
            sent.add(messageService.send(sender, GROUP, "message " + i, null).message().messageId());
        }

        MessageHistoryResponse newest = messageService.history(RAVI.userId(), GROUP, null, 3);
        assertThat(newest.items()).extracting(MessageDto::body)
                .containsExactly("message 5", "message 6", "message 7");
        assertThat(newest.hasMore()).isTrue();

        MessageHistoryResponse middle = messageService.history(RAVI.userId(), GROUP, newest.nextBefore(), 3);
        assertThat(middle.items()).extracting(MessageDto::body)
                .containsExactly("message 2", "message 3", "message 4");

        MessageHistoryResponse oldest = messageService.history(RAVI.userId(), GROUP, middle.nextBefore(), 3);
        assertThat(oldest.items()).extracting(MessageDto::messageId).containsExactly(sent.getFirst());
        assertThat(oldest.hasMore()).isFalse();
        assertThat(oldest.nextBefore()).isNull();
    }

    @Test
    void messagesSentInTheSameMicrosecondArePagedWithoutGapsOrRepeats() {
        UUID sender = ASHA.userId();
        for (int i = 0; i < 5; i++) {
            jdbc.update("INSERT INTO messages (group_id, sender_id, body, created_at) "
                    + "VALUES (?, ?, ?, TIMESTAMPTZ '2026-12-24 09:00:00+00')", GROUP, sender, "same " + i);
        }

        List<UUID> seen = new ArrayList<>();
        UUID before = null;
        do {
            MessageHistoryResponse page = messageService.history(sender, GROUP, before, 2);
            page.items().forEach(m -> seen.add(0, m.messageId()));
            before = page.nextBefore();
        } while (before != null);

        assertThat(seen).hasSize(5).doesNotHaveDuplicates();
    }

    @Test

    @Tag("TC-CHAT-01")
    void anotherGroupsHistoryIsNotShownAndItsMessagesAreNotACursor() {
        UUID otherGroup = UUID.randomUUID();
        when(groupServiceClient.isMember(otherGroup, ASHA.userId())).thenReturn(true);
        UUID foreign = messageService.send(ASHA, otherGroup, "elsewhere", null).message().messageId();
        messageService.send(ASHA, GROUP, "here", null);

        assertThat(messageService.history(ASHA.userId(), GROUP, null, null).items())
                .extracting(MessageDto::body).containsExactly("here");
        assertReason(() -> messageService.history(ASHA.userId(), GROUP, foreign, null),
                ChatException.Reason.BAD_REQUEST);
        assertReason(() -> messageService.history(UUID.randomUUID(), GROUP, null, null),
                ChatException.Reason.FORBIDDEN);
    }

    @Test

    @Tag("TC-CHAT-02")
    void theRulesOfTheSenderApply() {
        ruleService.updateRules(ADMIN, "REGION", "IN-KL", new UpdateChatRulesRequest(false, null, null));

        assertReason(() -> messageService.send(ASHA, GROUP, "hi", null), ChatException.Reason.FORBIDDEN);
        assertThat(messageService.send(RAVI, GROUP, "hi", null).created()).isTrue();

        ruleService.updateRules(ADMIN, "REGION", "IN-TN", new UpdateChatRulesRequest(null, 5, 2));
        assertReason(() -> messageService.send(RAVI, GROUP, "too long", null), ChatException.Reason.BAD_REQUEST);
        // One sent above, one more allowed this minute, then the limit.
        assertThat(messageService.send(RAVI, GROUP, "ok", null).created()).isTrue();
        assertReason(() -> messageService.send(RAVI, GROUP, "again", null), ChatException.Reason.TOO_MANY_REQUESTS);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM messages", Integer.class)).isEqualTo(2);
    }

    @Test

    @Tag("TC-CHAT-03")
    void concurrentRetriesOfOneSendStoreOneMessage() throws Exception {
        UUID clientId = UUID.randomUUID();
        Callable<SendResult> send = () -> messageService.send(ASHA, GROUP, "only once", clientId);
        List<SendResult> results = new ArrayList<>();
        try (ExecutorService pool = Executors.newFixedThreadPool(4)) {
            List<Future<SendResult>> futures = new ArrayList<>();
            for (int i = 0; i < 4; i++) {
                futures.add(pool.submit(send));
            }
            for (Future<SendResult> future : futures) {
                results.add(future.get());
            }
        }

        assertThat(results).extracting(r -> r.message().messageId()).containsOnly(results.getFirst().message().messageId());
        assertThat(results).filteredOn(SendResult::created).hasSize(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM messages", Integer.class)).isOne();
    }

    private static void assertReason(Runnable call, ChatException.Reason reason) {
        ChatException ex = catchThrowableOfType(ChatException.class, call::run);
        assertThat(ex).as("expected a ChatException").isNotNull();
        assertThat(ex.getReason()).isEqualTo(reason);
    }
}
