package com.circleup.chat.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import com.circleup.chat.grpc.client.GroupServiceClient;
import com.circleup.chat.live.ChatEventPublisher;
import com.circleup.chat.membership.MembershipGuard;
import com.circleup.chat.messages.MessageEntity;
import com.circleup.chat.messages.MessageRepository;
import com.circleup.chat.messages.MessageService;
import com.circleup.chat.messages.MessageType;
import com.circleup.chat.messages.SendRateLimiter;
import com.circleup.chat.notify.OfflineMemberNotifier;
import com.circleup.chat.reads.ChatReadStore;
import com.circleup.chat.rules.ChatRuleService;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.Pageable;
import org.springframework.test.util.ReflectionTestUtils;

class SharedAudioServiceTest {

    @Test
    void dispatchesSharedAudioToRepositoryAndRejectsUnknownKind() {
        UUID groupId = UUID.randomUUID();
        UUID userId = UUID.randomUUID();
        Instant now = Instant.parse("2026-12-31T06:00:00Z");

        MessageRepository repository = mock(MessageRepository.class);
        GroupServiceClient groups = mock(GroupServiceClient.class);
        MessageService service = new MessageService(
                repository,
                new MembershipGuard(groups),
                mock(ChatRuleService.class),
                mock(SendRateLimiter.class),
                mock(ChatReadStore.class),
                mock(ChatEventPublisher.class),
                mock(OfflineMemberNotifier.class),
                Clock.fixed(now, ZoneOffset.UTC)
        );
        when(groups.isMember(groupId, userId)).thenReturn(true);

        MessageEntity voice = MessageEntity.attachment(
                groupId, userId, MessageType.VOICE, null, null, null,
                UUID.randomUUID(), "voice-message.webm", "audio/webm", 1200L, 3000, now);
        ReflectionTestUtils.setField(voice, "id", UUID.randomUUID());
        when(repository.findSharedAudio(eq(groupId), any(), any(), any(Pageable.class)))
                .thenReturn(List.of(voice));

        var result = service.shared(userId, groupId, "audio", null, 20);
        assertThat(result.items()).hasSize(1);
        assertThat(result.items().getFirst().type()).isEqualTo(MessageType.VOICE);
        verify(repository).findSharedAudio(eq(groupId), any(), any(), any(Pageable.class));

        ChatException invalid = catchThrowableOfType(
                ChatException.class,
                () -> service.shared(userId, groupId, "MUSIC", null, 20)
        );
        assertThat(invalid.getReason()).isEqualTo(Reason.BAD_REQUEST);
        assertThat(invalid.getMessage()).contains("AUDIO");
    }
}
