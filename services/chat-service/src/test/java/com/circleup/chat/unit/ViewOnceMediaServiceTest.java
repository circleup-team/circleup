package com.circleup.chat.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import com.circleup.chat.grpc.client.GroupServiceClient;
import com.circleup.chat.live.ChatEvent;
import com.circleup.chat.live.ChatEventPublisher;
import com.circleup.chat.membership.MembershipGuard;
import com.circleup.chat.messages.AttachmentRequest;
import com.circleup.chat.messages.MessageDto;
import com.circleup.chat.messages.MessageEntity;
import com.circleup.chat.messages.MessageRepository;
import com.circleup.chat.messages.MessageService;
import com.circleup.chat.messages.MessageService.ViewOnceOpenResponse;
import com.circleup.chat.messages.PinDuration;
import com.circleup.chat.messages.SendRateLimiter;
import com.circleup.chat.notify.OfflineMemberNotifier;
import com.circleup.chat.reads.ChatReadStore;
import com.circleup.chat.rules.ChatRuleService;
import com.circleup.chat.rules.EffectiveChatRules;
import com.circleup.common.security.CurrentUser;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.Pageable;
import org.springframework.test.util.ReflectionTestUtils;

class ViewOnceMediaServiceTest {

    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID SENDER_ID = UUID.randomUUID();
    private static final UUID RECIPIENT_ID = UUID.randomUUID();
    private static final CurrentUser SENDER = new CurrentUser(SENDER_ID, "USER", "IN-KL", "org-1");
    private static final CurrentUser RECIPIENT = new CurrentUser(RECIPIENT_ID, "USER", "IN-KL", "org-1");
    private static final Instant NOW = Instant.parse("2026-12-31T05:00:00Z");
    private static final EffectiveChatRules DEFAULTS = new EffectiveChatRules(true, 2000, 30);

    private final MessageRepository repository = mock(MessageRepository.class);
    private final GroupServiceClient groups = mock(GroupServiceClient.class);
    private final ChatRuleService rules = mock(ChatRuleService.class);
    private final SendRateLimiter rateLimiter = mock(SendRateLimiter.class);
    private final ChatReadStore readStore = mock(ChatReadStore.class);
    private final ChatEventPublisher events = mock(ChatEventPublisher.class);
    private final OfflineMemberNotifier notifier = mock(OfflineMemberNotifier.class);
    private final MessageService service = new MessageService(
            repository,
            new MembershipGuard(groups),
            rules,
            rateLimiter,
            readStore,
            events,
            notifier,
            Clock.fixed(NOW, ZoneOffset.UTC)
    );

    @BeforeEach
    void setup() {
        when(groups.isMember(GROUP, SENDER_ID)).thenReturn(true);
        when(groups.isMember(GROUP, RECIPIENT_ID)).thenReturn(true);
        when(groups.memberRole(GROUP, SENDER_ID)).thenReturn(Optional.of("OWNER"));
        when(rules.getEffectiveRules("org-1", "IN-KL")).thenReturn(DEFAULTS);
        when(rateLimiter.tryAcquire(any(), any(), anyInt())).thenReturn(true);
        when(repository.saveAndFlush(any())).thenAnswer(call -> withId(call.getArgument(0)));
    }

    @Test
    void rejectsViewOnceOnVoiceAndNonVideoFiles() {
        assertReason(() -> service.sendAttachment(
                SENDER, GROUP, null, UUID.randomUUID(), null,
                new AttachmentRequest(UUID.randomUUID(), "VOICE", "note.webm", "audio/webm", 1024L, 2000, true)),
                Reason.BAD_REQUEST);
        assertReason(() -> service.sendAttachment(
                SENDER, GROUP, null, UUID.randomUUID(), null,
                new AttachmentRequest(UUID.randomUUID(), "FILE", "doc.pdf", "application/pdf", 1024L, null, true)),
                Reason.BAD_REQUEST);
        assertReason(() -> service.sendAttachment(
                SENDER, GROUP, null, UUID.randomUUID(), null,
                new AttachmentRequest(UUID.randomUUID(), "FILE", "clip.mov", "video/quicktime", 1024L, null, true)),
                Reason.BAD_REQUEST);
        verify(repository, never()).saveAndFlush(any());
    }

    @Test
    void hidesThumbnailAndCaptionInReplyQuotesAndBlocksPinning() {
        UUID photoId = UUID.randomUUID();
        MessageDto photo = service.sendAttachment(
                SENDER, GROUP, "secret photo caption", UUID.randomUUID(), null,
                new AttachmentRequest(photoId, "IMAGE", "secret.jpg", "image/jpeg", 2048L, null, true)
        ).message();

        assertThat(photo.attachment().viewOnce()).isTrue();
        assertThat(photo.attachment().viewedByMe()).isFalse();
        assertThat(photo.attachment().thumbnailUrl()).isNull();

        MessageEntity storedPhoto = withKnownId(photo.messageId(), MessageEntity.attachment(
                GROUP, SENDER_ID, photo.type(), "secret photo caption", null, null,
                photoId, "secret.jpg", "image/jpeg", 2048L, null, true, NOW));
        when(repository.findByIdAndGroupId(photo.messageId(), GROUP)).thenReturn(Optional.of(storedPhoto));

        MessageDto reply = service.send(RECIPIENT, GROUP, "Nice!", UUID.randomUUID(), photo.messageId()).message();
        assertThat(reply.replyTo().body()).isEqualTo("One-time photo");

        assertReason(() -> service.pin(SENDER, GROUP, photo.messageId(), PinDuration.DAY), Reason.BAD_REQUEST);
    }

    @Test
    void openViewOnceRejectsSenderRecordsFirstOpenAndEmitsSenderOnlyEvent() {
        UUID videoId = UUID.randomUUID();
        MessageEntity video = withId(MessageEntity.attachment(
                GROUP, SENDER_ID, com.circleup.chat.messages.MessageType.FILE, "secret video", null, null,
                videoId, "clip.mp4", "video/mp4", 4096L, null, true, NOW));
        when(repository.findByIdAndGroupId(video.getId(), GROUP)).thenReturn(Optional.of(video));
        when(repository.recordViewOnceOpen(video.getId(), RECIPIENT_ID, NOW)).thenReturn(1, 0);

        assertReason(() -> service.openViewOnce(SENDER_ID, GROUP, video.getId()), Reason.FORBIDDEN);

        ViewOnceOpenResponse first = service.openViewOnce(RECIPIENT_ID, GROUP, video.getId());
        assertThat(first.opened()).isTrue();
        assertThat(first.attachmentId()).isEqualTo(videoId);
        verify(events).publish(ChatEvent.viewOnceOpened(GROUP, video.getId(), RECIPIENT_ID, NOW));

        ViewOnceOpenResponse repeat = service.openViewOnce(RECIPIENT_ID, GROUP, video.getId());
        assertThat(repeat.opened()).isTrue();
        verify(events, org.mockito.Mockito.times(1))
                .publish(ChatEvent.viewOnceOpened(GROUP, video.getId(), RECIPIENT_ID, NOW));

        when(repository.findNewest(any(), any(Pageable.class))).thenReturn(List.of(video));
        when(repository.findViewOnceOpenedByUser(RECIPIENT_ID, List.of(video.getId())))
                .thenReturn(List.of(video.getId()));
        MessageDto historyItem = service.history(RECIPIENT_ID, GROUP, null, 20).items().getFirst();
        assertThat(historyItem.attachment().viewedByMe()).isTrue();
    }

    private static void assertReason(Runnable action, Reason expected) {
        ChatException thrown = catchThrowableOfType(ChatException.class, action::run);
        assertThat(thrown).isNotNull();
        assertThat(thrown.getReason()).isEqualTo(expected);
    }

    private static MessageEntity withId(MessageEntity entity) {
        return withKnownId(entity.getId() == null ? UUID.randomUUID() : entity.getId(), entity);
    }

    private static MessageEntity withKnownId(UUID id, MessageEntity entity) {
        ReflectionTestUtils.setField(entity, "id", id);
        return entity;
    }
}
