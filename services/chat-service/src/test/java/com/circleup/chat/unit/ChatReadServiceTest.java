package com.circleup.chat.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.circleup.chat.exception.ChatException;
import com.circleup.chat.grpc.client.GroupServiceClient;
import com.circleup.chat.live.ChatEventPublisher;
import com.circleup.chat.membership.MembershipGuard;
import com.circleup.chat.messages.MessageEntity;
import com.circleup.chat.messages.MessageRepository;
import com.circleup.chat.notify.OfflineMemberNotifier;
import com.circleup.chat.reads.ChatReadService;
import com.circleup.chat.reads.ChatReadStore;
import java.time.Clock;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class ChatReadServiceTest {

    @Test
    void withReadTicksOffNothingIsPublishedAndTheEndpointIsNotThere() {
        UUID group = UUID.randomUUID();
        UUID user = UUID.randomUUID();
        UUID message = UUID.randomUUID();
        MessageRepository messages = mock(MessageRepository.class);
        ChatReadStore store = mock(ChatReadStore.class);
        GroupServiceClient groups = mock(GroupServiceClient.class);
        ChatEventPublisher events = mock(ChatEventPublisher.class);
        ChatReadService service = new ChatReadService(messages, store, new MembershipGuard(groups),
                mock(OfflineMemberNotifier.class), events, Clock.systemUTC(), false);
        when(groups.isMember(group, user)).thenReturn(true);
        when(messages.findByIdAndGroupId(message, group))
                .thenReturn(Optional.of(MessageEntity.text(group, UUID.randomUUID(), "hi", null, Instant.now())));
        when(store.advance(any(), any(), any(), any(), any())).thenReturn(true);

        assertThat(service.markRead(user, group, message).unreadCount()).isZero();
        verifyNoInteractions(events);
        ChatException refused = catchThrowableOfType(ChatException.class, () -> service.reads(user, group));
        assertThat(refused.getReason()).isEqualTo(ChatException.Reason.NOT_FOUND);
    }
}
