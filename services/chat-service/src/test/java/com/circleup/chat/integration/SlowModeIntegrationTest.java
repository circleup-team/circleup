package com.circleup.chat.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.Mockito.when;

import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import com.circleup.chat.grpc.client.GroupServiceClient;
import com.circleup.chat.grpc.client.GroupServiceClient.ChatMemberAccessSnapshot;
import com.circleup.chat.messages.MessageRepository;
import com.circleup.chat.messages.MessageService;
import com.circleup.chat.slowmode.EnqueueMessageRequest;
import com.circleup.chat.slowmode.SlowModeQueueDto;
import com.circleup.chat.slowmode.SlowModeQueueService;
import com.circleup.chat.slowmode.SlowModeTracker;
import com.circleup.common.security.CurrentUser;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

/**
 * Verifies Flyway V13 ({@code chat_slow_mode_queue}), Hibernate {@code ddl-auto: validate}, Redis
 * cooldown tracking, and 1-by-1 slow mode stack release against real PostgreSQL and Redis.
 */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.NONE,
        properties = {
                "circleup.chat.group-service.enabled=false",
                "circleup.grpc.enabled=false",
                "circleup.chat.slowmode.poll-interval-ms=600000"
        })
@Testcontainers(disabledWithoutDocker = true)
class SlowModeIntegrationTest {

    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID OWNER_ID = UUID.randomUUID();
    private static final UUID MEMBER_ID = UUID.randomUUID();
    private static final CurrentUser MEMBER = new CurrentUser(MEMBER_ID, "USER", "IN-KL", "org-1");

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

    @Autowired
    private MessageService messageService;

    @Autowired
    private SlowModeQueueService slowModeQueueService;

    @Autowired
    private SlowModeTracker slowModeTracker;

    @Autowired
    private MessageRepository messageRepository;

    @Autowired
    private StringRedisTemplate redisTemplate;

    @BeforeEach
    void resetState() {
        redisTemplate.execute((RedisCallback<Void>) connection -> {
            connection.serverCommands().flushDb();
            return null;
        });
        when(groups.isMember(GROUP, OWNER_ID)).thenReturn(true);
        when(groups.isMember(GROUP, MEMBER_ID)).thenReturn(true);
        when(groups.chatMemberAccess(GROUP, MEMBER_ID)).thenReturn(Optional.of(
                new ChatMemberAccessSnapshot(true, "MEMBER", false, null, "EVERYONE",
                        true, true, true, true, false, 5, false)));
    }

    @Test
    void slowModeCooldownAndStackedReleasePersistAcrossPostgresAndRedis() {
        messageService.send(MEMBER, GROUP, "first pg", null);
        assertThat(catchThrowableOfType(ChatException.class,
                () -> messageService.send(MEMBER, GROUP, "blocked", null)).getReason())
                .isEqualTo(Reason.TOO_MANY_REQUESTS);

        SlowModeQueueDto first = slowModeQueueService.enqueue(MEMBER, GROUP, new EnqueueMessageRequest("queued 1", null, null));
        SlowModeQueueDto second = slowModeQueueService.enqueue(MEMBER, GROUP, new EnqueueMessageRequest("queued 2", null, null));
        assertThat(first.position()).isEqualTo(1);
        assertThat(second.position()).isEqualTo(2);
        assertThat(slowModeQueueService.listQueued(MEMBER_ID, GROUP)).hasSize(2);

        // Simulate cooldown elapsed by clearing Redis cooldown and lowering slowModeSeconds briefly via mock, then 1 tick releases only #1
        slowModeTracker.markSent(GROUP, MEMBER_ID, Instant.now().minusSeconds(60), 5);
        // Set head due in DB by triggering cancel/enqueue or disabling slow mode? Even better: flip slowMode to 0s, run 1 tick -> releases 1 ONLY!
        when(groups.chatMemberAccess(GROUP, MEMBER_ID)).thenReturn(Optional.of(
                new ChatMemberAccessSnapshot(true, "MEMBER", false, null, "EVERYONE",
                        true, true, true, true, false, 0, false)));
        slowModeQueueService.processDueQueues();
        assertThat(slowModeQueueService.listQueued(MEMBER_ID, GROUP)).hasSize(1);
        assertThat(messageService.history(MEMBER_ID, GROUP, null, 10).items())
                .extracting("body")
                .contains("first pg", "queued 1")
                .doesNotContain("queued 2");

        // Second tick releases #2
        slowModeQueueService.processDueQueues();
        assertThat(slowModeQueueService.listQueued(MEMBER_ID, GROUP)).isEmpty();
        assertThat(messageService.history(MEMBER_ID, GROUP, null, 10).items())
                .extracting("body")
                .contains("first pg", "queued 1", "queued 2");
        assertThat(messageRepository.count()).isGreaterThanOrEqualTo(3L);
    }
}
