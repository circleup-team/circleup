package com.circleup.chat.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.Mockito.when;

import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import com.circleup.chat.grpc.client.GroupServiceClient;
import com.circleup.chat.grpc.client.GroupServiceClient.ChatMemberAccessSnapshot;
import com.circleup.chat.messages.AttachmentRequest;
import com.circleup.chat.messages.MessageDto;
import com.circleup.chat.messages.MessageRepository;
import com.circleup.chat.messages.MessageService;
import com.circleup.chat.messages.PinDuration;
import com.circleup.chat.slowmode.EnqueueMessageRequest;
import com.circleup.chat.slowmode.SlowModeQueueDto;
import com.circleup.chat.slowmode.SlowModeQueueService;
import com.circleup.common.security.CurrentUser;
import java.util.List;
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
 * Verifies Flyway V14 ({@code attachment_view_once}, {@code message_view_once_opens}), Hibernate
 * {@code ddl-auto: validate}, shared/search exclusion, per-user open state, and slow-mode queue
 * view-once preservation against real PostgreSQL and Redis.
 */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.NONE,
        properties = {
                "circleup.chat.group-service.enabled=false",
                "circleup.grpc.enabled=false",
                "circleup.chat.slowmode.poll-interval-ms=600000"
        })
@Testcontainers(disabledWithoutDocker = true)
class ViewOnceIntegrationTest {

    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID SENDER_ID = UUID.randomUUID();
    private static final UUID RECIPIENT_ID = UUID.randomUUID();
    private static final UUID OTHER_ID = UUID.randomUUID();
    private static final CurrentUser SENDER = new CurrentUser(SENDER_ID, "USER", "IN-KL", "org-1");
    private static final CurrentUser RECIPIENT = new CurrentUser(RECIPIENT_ID, "USER", "IN-KL", "org-1");
    private static final CurrentUser OTHER = new CurrentUser(OTHER_ID, "USER", "IN-KL", "org-1");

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
    private MessageRepository messageRepository;

    @Autowired
    private StringRedisTemplate redisTemplate;

    @BeforeEach
    void resetState() {
        redisTemplate.execute((RedisCallback<Void>) connection -> {
            connection.serverCommands().flushDb();
            return null;
        });
        when(groups.isMember(GROUP, SENDER_ID)).thenReturn(true);
        when(groups.isMember(GROUP, RECIPIENT_ID)).thenReturn(true);
        when(groups.isMember(GROUP, OTHER_ID)).thenReturn(true);
        when(groups.memberRole(GROUP, SENDER_ID)).thenReturn(Optional.of("OWNER"));
        when(groups.chatMemberAccess(GROUP, SENDER_ID)).thenReturn(Optional.of(
                new ChatMemberAccessSnapshot(true, "OWNER", false, null, "EVERYONE",
                        true, true, true, true, 0, false)));
        when(groups.chatMemberAccess(GROUP, RECIPIENT_ID)).thenReturn(Optional.of(
                new ChatMemberAccessSnapshot(true, "MEMBER", false, null, "EVERYONE",
                        true, true, true, true, 0, false)));
        when(groups.chatMemberAccess(GROUP, OTHER_ID)).thenReturn(Optional.of(
                new ChatMemberAccessSnapshot(true, "MEMBER", false, null, "EVERYONE",
                        true, true, true, true, 5, false)));
    }

    @Test
    void persistsViewOnceFlagPerRecipientOpenStateAndExcludesFromSharedAndSearch() {
        UUID photoId = UUID.randomUUID();
        MessageDto sent = messageService.sendAttachment(
                SENDER,
                GROUP,
                "secret caption https://example.com/hidden",
                UUID.randomUUID(),
                null,
                new AttachmentRequest(photoId, "IMAGE", "secret.jpg", "image/jpeg", 4096L, null, true)
        ).message();

        assertThat(sent.attachment().viewOnce()).isTrue();
        assertThat(sent.attachment().viewedByMe()).isFalse();
        assertThat(sent.attachment().thumbnailUrl()).isNull();

        assertThat(messageService.shared(RECIPIENT_ID, GROUP, "MEDIA", null, 20).items())
                .extracting(MessageDto::messageId)
                .doesNotContain(sent.messageId());
        assertThat(messageService.shared(RECIPIENT_ID, GROUP, "LINKS", null, 20).items())
                .extracting(MessageDto::messageId)
                .doesNotContain(sent.messageId());
        assertThat(messageService.search(RECIPIENT_ID, GROUP, "secret", null, 20).items())
                .extracting(MessageDto::messageId)
                .doesNotContain(sent.messageId());

        assertThat(catchThrowableOfType(ChatException.class,
                () -> messageService.pin(SENDER, GROUP, sent.messageId(), PinDuration.ALWAYS)).getReason())
                .isEqualTo(Reason.BAD_REQUEST);
        assertThat(catchThrowableOfType(ChatException.class,
                () -> messageService.openViewOnce(SENDER_ID, GROUP, sent.messageId())).getReason())
                .isEqualTo(Reason.FORBIDDEN);

        messageService.openViewOnce(RECIPIENT_ID, GROUP, sent.messageId());
        // Idempotent repeat open stays 200 and only records one row.
        messageService.openViewOnce(RECIPIENT_ID, GROUP, sent.messageId());
        assertThat(messageRepository.findViewOnceOpenedByUser(RECIPIENT_ID, List.of(sent.messageId())))
                .containsExactly(sent.messageId());

        MessageDto asRecipient = messageService.history(RECIPIENT_ID, GROUP, null, 20).items().stream()
                .filter(item -> item.messageId().equals(sent.messageId()))
                .findFirst().orElseThrow();
        MessageDto asOther = messageService.history(OTHER_ID, GROUP, null, 20).items().stream()
                .filter(item -> item.messageId().equals(sent.messageId()))
                .findFirst().orElseThrow();
        assertThat(asRecipient.attachment().viewedByMe()).isTrue();
        assertThat(asOther.attachment().viewedByMe()).isFalse();
    }

    @Test
    void slowModeQueuePreservesViewOnceOnRelease() {
        UUID videoId = UUID.randomUUID();
        SlowModeQueueDto queued = slowModeQueueService.enqueue(
                OTHER,
                GROUP,
                new EnqueueMessageRequest(
                        "queued secret",
                        null,
                        new AttachmentRequest(videoId, "FILE", "clip.mp4", "video/mp4", 8192L, null, true)
                )
        );
        assertThat(queued.attachmentViewOnce()).isTrue();

        when(groups.chatMemberAccess(GROUP, OTHER_ID)).thenReturn(Optional.of(
                new ChatMemberAccessSnapshot(true, "MEMBER", false, null, "EVERYONE",
                        true, true, true, true, 0, false)));
        slowModeQueueService.processDueQueues();

        MessageDto released = messageService.history(RECIPIENT_ID, GROUP, null, 20).items().stream()
                .filter(item -> item.attachment() != null && videoId.equals(item.attachment().attachmentId()))
                .findFirst().orElseThrow();
        assertThat(released.attachment().viewOnce()).isTrue();
        assertThat(released.attachment().viewedByMe()).isFalse();
    }
}
