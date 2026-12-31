package com.circleup.chat.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import com.circleup.chat.grpc.client.GroupServiceClient;
import com.circleup.chat.live.ChatEvent;
import com.circleup.chat.live.ChatEventPublisher;
import com.circleup.chat.membership.MembershipGuard;
import com.circleup.chat.messages.MessageDto;
import com.circleup.chat.messages.MessageEntity;
import com.circleup.chat.messages.MessageRepository;
import com.circleup.chat.messages.MessageService;
import com.circleup.chat.messages.MessageType;
import com.circleup.chat.messages.PinDuration;
import com.circleup.chat.messages.SendRateLimiter;
import com.circleup.chat.notify.OfflineMemberNotifier;
import com.circleup.chat.reads.ChatReadStore;
import com.circleup.chat.rules.ChatRuleService;
import com.circleup.chat.rules.EffectiveChatRules;
import com.circleup.common.security.CurrentUser;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.test.util.ReflectionTestUtils;

class MessageActionsServiceTest {

    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID TARGET_GROUP = UUID.randomUUID();
    private static final UUID SENDER_ID = UUID.randomUUID();
    private static final UUID OTHER_ID = UUID.randomUUID();
    private static final UUID ADMIN_ID = UUID.randomUUID();
    private static final CurrentUser SENDER = new CurrentUser(SENDER_ID, "USER", "IN-KL", "org-1");
    private static final CurrentUser OTHER = new CurrentUser(OTHER_ID, "USER", "IN-KL", "org-1");
    private static final CurrentUser ADMIN = new CurrentUser(ADMIN_ID, "USER", "IN-KL", "org-1");
    private static final Instant CREATED = Instant.parse("2026-12-25T10:00:00.123456Z");
    private static final Instant ACTION_NOW = Instant.parse("2026-12-25T10:05:00.123456Z");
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
            Clock.fixed(ACTION_NOW, ZoneOffset.UTC));

    @BeforeEach
    void setUp() {
        when(groups.isMember(GROUP, SENDER_ID)).thenReturn(true);
        when(groups.isMember(GROUP, OTHER_ID)).thenReturn(true);
        when(groups.memberRole(GROUP, ADMIN_ID)).thenReturn(Optional.of("ADMIN"));
        when(groups.memberRole(GROUP, OTHER_ID)).thenReturn(Optional.of("OWNER"));
        when(groups.memberRole(GROUP, SENDER_ID)).thenReturn(Optional.of("MEMBER"));
        when(rules.getEffectiveRules("org-1", "IN-KL")).thenReturn(DEFAULTS);
        when(rateLimiter.tryAcquire(any(), any(), anyInt())).thenReturn(true);
        when(repository.saveAndFlush(any())).thenAnswer(call -> {
            MessageEntity entity = call.getArgument(0);
            if (entity.getId() == null) {
                ReflectionTestUtils.setField(entity, "id", UUID.randomUUID());
            }
            return entity;
        });
    }

    @Test
    void editOwnMessageUpdatesBodySetsEditedAtAndBroadcastsMessageEdited() {
        UUID msgId = UUID.randomUUID();
        MessageEntity entity = textEntity(msgId, GROUP, SENDER_ID, "original text");
        when(repository.findByIdAndGroupId(msgId, GROUP)).thenReturn(Optional.of(entity));

        MessageDto edited = service.edit(SENDER, GROUP, msgId, "  updated text  ");

        assertThat(edited.body()).isEqualTo("updated text");
        assertThat(edited.editedAt()).isEqualTo(ACTION_NOW);

        ArgumentCaptor<ChatEvent> eventCaptor = ArgumentCaptor.forClass(ChatEvent.class);
        verify(events).publish(eventCaptor.capture());
        assertThat(eventCaptor.getValue().type()).isEqualTo(ChatEvent.MESSAGE_EDITED);
        assertThat(eventCaptor.getValue().message().body()).isEqualTo("updated text");
        assertThat(eventCaptor.getValue().message().editedAt()).isEqualTo(ACTION_NOW);
    }

    @Test
    void editRejectsOtherUsersMessagesBlankTextAndSystemMessages() {
        UUID msgId = UUID.randomUUID();
        MessageEntity entity = textEntity(msgId, GROUP, SENDER_ID, "original text");
        when(repository.findByIdAndGroupId(msgId, GROUP)).thenReturn(Optional.of(entity));

        assertReason(() -> service.edit(OTHER, GROUP, msgId, "hijack"), Reason.FORBIDDEN);
        assertReason(() -> service.edit(SENDER, GROUP, msgId, "   "), Reason.BAD_REQUEST);

        MessageEntity sys = MessageEntity.system(GROUP, "Call ended", CREATED);
        ReflectionTestUtils.setField(sys, "id", msgId);
        when(repository.findByIdAndGroupId(msgId, GROUP)).thenReturn(Optional.of(sys));
        assertReason(() -> service.edit(SENDER, GROUP, msgId, "new body"), Reason.BAD_REQUEST);
    }

    @Test
    void membersPinOnlyWhileTheOwnerLetsThemAndTheyMayWrite() {
        UUID msgId = UUID.randomUUID();
        MessageEntity entity = textEntity(msgId, GROUP, OTHER_ID, "Meet at gate 2");
        when(repository.findByIdAndGroupId(msgId, GROUP)).thenReturn(Optional.of(entity));

        when(groups.chatMemberAccess(GROUP, SENDER_ID)).thenReturn(memberAccess(false, "EVERYONE", false));
        assertReason(() -> service.pin(SENDER, GROUP, msgId, PinDuration.WEEK), Reason.FORBIDDEN);

        when(groups.chatMemberAccess(GROUP, SENDER_ID)).thenReturn(memberAccess(false, "EVERYONE", true));
        assertThat(service.pin(SENDER, GROUP, msgId, PinDuration.WEEK).pinnedBy()).isEqualTo(SENDER_ID);
        assertThat(service.unpin(SENDER, GROUP, msgId).pinnedAt()).isNull();

        when(groups.chatMemberAccess(GROUP, SENDER_ID)).thenReturn(memberAccess(true, "EVERYONE", true));
        assertReason(() -> service.pin(SENDER, GROUP, msgId, PinDuration.WEEK), Reason.FORBIDDEN);

        when(groups.chatMemberAccess(GROUP, SENDER_ID)).thenReturn(memberAccess(false, "OWNER_ONLY", true));
        assertReason(() -> service.pin(SENDER, GROUP, msgId, PinDuration.WEEK), Reason.FORBIDDEN);
    }

    private static Optional<GroupServiceClient.ChatMemberAccessSnapshot> memberAccess(
            boolean muted, String sendMessagesMode, boolean pins) {
        return Optional.of(new GroupServiceClient.ChatMemberAccessSnapshot(
                true, "MEMBER", muted, null, sendMessagesMode, true, true, true, true, pins, 0, false));
    }

    @Test
    void pinUnpinRequireOwnerAndBroadcastEvents() {
        UUID msgId = UUID.randomUUID();
        MessageEntity entity = textEntity(msgId, GROUP, SENDER_ID, "Meet at gate 2");
        when(repository.findByIdAndGroupId(msgId, GROUP)).thenReturn(Optional.of(entity));

        assertReason(() -> service.pin(SENDER, GROUP, msgId, PinDuration.WEEK), Reason.FORBIDDEN);
        assertReason(() -> service.pin(ADMIN, GROUP, msgId, PinDuration.WEEK), Reason.FORBIDDEN);

        MessageDto pinned = service.pin(OTHER, GROUP, msgId, PinDuration.WEEK);
        assertThat(pinned.pinnedUntil()).isEqualTo(ACTION_NOW.plus(Duration.ofDays(7)));
        assertThat(pinned.pinnedAt()).isEqualTo(ACTION_NOW);
        assertThat(PinDuration.of(null).endsAt(ACTION_NOW)).isNull();
        assertThat(PinDuration.of("24h").endsAt(ACTION_NOW)).isEqualTo(ACTION_NOW.plus(Duration.ofDays(1)));
        assertReason(() -> PinDuration.of("1y"), Reason.BAD_REQUEST);
        assertThat(pinned.pinnedBy()).isEqualTo(OTHER_ID);

        when(repository.findPinned(GROUP, ACTION_NOW)).thenReturn(List.of(entity));
        assertThat(service.pinned(SENDER_ID, GROUP)).hasSize(1);

        MessageDto unpinned = service.unpin(OTHER, GROUP, msgId);
        assertThat(unpinned.pinnedAt()).isNull();
        assertThat(unpinned.pinnedBy()).isNull();
        assertThat(unpinned.pinnedUntil()).isNull();

        ArgumentCaptor<ChatEvent> eventCaptor = ArgumentCaptor.forClass(ChatEvent.class);
        verify(events, org.mockito.Mockito.times(2)).publish(eventCaptor.capture());
        assertThat(eventCaptor.getAllValues().get(0).type()).isEqualTo(ChatEvent.MESSAGE_PINNED);
        assertThat(eventCaptor.getAllValues().get(1).type()).isEqualTo(ChatEvent.MESSAGE_UNPINNED);
    }

    @Test
    void forwardCopiesMessageWhenMemberOfBothGroupsAndBlocksNonMemberOfTarget() {
        UUID msgId = UUID.randomUUID();
        MessageEntity source = textEntity(msgId, GROUP, OTHER_ID, "Hotel confirmation #42");
        when(repository.findByIdAndGroupId(msgId, GROUP)).thenReturn(Optional.of(source));

        when(groups.isMember(TARGET_GROUP, SENDER_ID)).thenReturn(false);
        assertReason(() -> service.forward(SENDER, GROUP, msgId, TARGET_GROUP), Reason.FORBIDDEN);
        verifyNoInteractions(events);

        when(groups.isMember(TARGET_GROUP, SENDER_ID)).thenReturn(true);
        MessageDto forwarded = service.forward(SENDER, GROUP, msgId, TARGET_GROUP);

        assertThat(forwarded.groupId()).isEqualTo(TARGET_GROUP);
        assertThat(forwarded.senderId()).isEqualTo(SENDER_ID);
        assertThat(forwarded.body()).isEqualTo("Hotel confirmation #42");
        assertThat(forwarded.forwardedFromGroupId()).isEqualTo(GROUP);
        assertThat(forwarded.forwardedFromMessageId()).isEqualTo(msgId);

        ArgumentCaptor<ChatEvent> eventCaptor = ArgumentCaptor.forClass(ChatEvent.class);
        verify(events).publish(eventCaptor.capture());
        assertThat(eventCaptor.getValue().type()).isEqualTo(ChatEvent.MESSAGE);
        assertThat(eventCaptor.getValue().groupId()).isEqualTo(TARGET_GROUP);
        verify(notifier).messageSent(forwarded);
    }

    private static MessageEntity textEntity(UUID id, UUID groupId, UUID senderId, String body) {
        MessageEntity entity = MessageEntity.text(groupId, senderId, body, null, CREATED);
        ReflectionTestUtils.setField(entity, "id", id);
        return entity;
    }

    private static void assertReason(Runnable action, Reason expected) {
        ChatException thrown = catchThrowableOfType(ChatException.class, action::run);
        assertThat(thrown).isNotNull();
        assertThat(thrown.getReason()).isEqualTo(expected);
    }
}
