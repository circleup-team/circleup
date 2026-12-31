package com.circleup.chat.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.chat.direct.DirectChatDto;
import com.circleup.chat.direct.DirectChatService;
import com.circleup.chat.direct.DirectConversation;
import com.circleup.chat.direct.DirectConversationStore;
import com.circleup.chat.direct.DirectConversationStore.Pair;
import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import com.circleup.chat.grpc.client.GroupServiceClient;
import com.circleup.chat.grpc.client.GroupServiceClient.DirectContact;
import com.circleup.chat.grpc.client.GroupServiceException;
import com.circleup.chat.live.ChatPresence;
import com.circleup.chat.membership.MembershipGuard;
import com.circleup.chat.messages.MessageDto;
import com.circleup.chat.messages.MessageType;
import com.circleup.chat.notify.OfflineMemberNotifier;
import com.circleup.chat.rules.ChatRuleService;
import com.circleup.chat.rules.EffectiveChatRules;
import com.circleup.common.security.CurrentUser;
import io.grpc.Status;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;

class DirectChatServiceTest {

    private static final UUID ASHA_ID = UUID.fromString("11111111-1111-4111-8111-111111111111");
    private static final UUID RAVI_ID = UUID.fromString("22222222-2222-4222-8222-222222222222");
    private static final UUID OUTSIDER_ID = UUID.fromString("99999999-9999-4999-8999-999999999999");
    private static final UUID CONV_ID = UUID.randomUUID();
    private static final CurrentUser ASHA = new CurrentUser(ASHA_ID, "USER", "IN-KL", "org-1");
    private static final DirectContact ALLOWED = new DirectContact(true, false);
    private static final DirectContact NOT_ALLOWED = new DirectContact(false, false);
    private static final DirectContact BLOCKED = new DirectContact(false, true);
    private static final Instant NOW = Instant.parse("2026-12-25T10:00:00Z");

    private final DirectConversationStore store = mock(DirectConversationStore.class);
    private final GroupServiceClient groupService = mock(GroupServiceClient.class);
    private final ChatRuleService ruleService = mock(ChatRuleService.class);

    private DirectChatService service;
    private MembershipGuard guard;

    @BeforeEach
    void setUp() {
        when(ruleService.getEffectiveRules("org-1", "IN-KL"))
                .thenReturn(new EffectiveChatRules(true, 2000, 30, true));
        when(groupService.canDirectMessage(ASHA_ID, RAVI_ID)).thenReturn(ALLOWED);
        when(store.findByPair(ASHA_ID, RAVI_ID)).thenReturn(Optional.empty());
        when(store.getOrCreate(ASHA_ID, RAVI_ID, NOW))
                .thenReturn(new DirectConversation(CONV_ID, RAVI_ID, NOW));

        guard = new MembershipGuard(groupService, store);
        service = new DirectChatService(store, guard, ruleService, Clock.fixed(NOW, ZoneOffset.UTC));
    }

    @Test
    void opensNewDirectChatAndReopensExistingEvenWhenBlockedLater() {
        DirectChatDto created = service.openOrCreate(ASHA, RAVI_ID);
        assertThat(created.conversationId()).isEqualTo(CONV_ID);
        assertThat(created.peerUserId()).isEqualTo(RAVI_ID);
        assertThat(created.canSend()).isTrue();
        assertThat(created.readOnlyReason()).isNull();

        when(store.findByPair(ASHA_ID, RAVI_ID))
                .thenReturn(Optional.of(new DirectConversation(CONV_ID, RAVI_ID, NOW)));
        when(groupService.canDirectMessage(ASHA_ID, RAVI_ID)).thenReturn(BLOCKED);

        DirectChatDto reopened = service.openOrCreate(ASHA, RAVI_ID);
        assertThat(reopened.conversationId()).isEqualTo(CONV_ID);
        assertThat(reopened.canSend()).isFalse();
        assertThat(reopened.readOnlyReason()).isEqualTo(MembershipGuard.MSG_BLOCKED);
        assertThat(reopened.readOnlyCode()).isEqualTo("USER_BLOCKED");

        when(groupService.canDirectMessage(ASHA_ID, RAVI_ID)).thenReturn(NOT_ALLOWED);
        DirectChatDto friendsOnly = service.openOrCreate(ASHA, RAVI_ID);
        assertThat(friendsOnly.canSend()).isFalse();
        assertThat(friendsOnly.readOnlyReason()).isEqualTo(MembershipGuard.MSG_NOT_ALLOWED);
        assertThat(friendsOnly.readOnlyCode()).isEqualTo("DM_NOT_ALLOWED");
        verify(store, times(1)).getOrCreate(eq(ASHA_ID), eq(RAVI_ID), any());
    }

    @Test
    void refusesNewDirectChatWhenNotAllowedOrBlockedOrDisabledOrUnavailable() {
        assertThat(catchThrowableOfType(ChatException.class,
                () -> service.openOrCreate(ASHA, ASHA_ID)).getReason()).isEqualTo(Reason.BAD_REQUEST);

        when(ruleService.getEffectiveRules("org-1", "IN-KL"))
                .thenReturn(new EffectiveChatRules(true, 2000, 30, false));
        assertThat(catchThrowableOfType(ChatException.class,
                () -> service.openOrCreate(ASHA, RAVI_ID)).getReason()).isEqualTo(Reason.FORBIDDEN);

        when(ruleService.getEffectiveRules("org-1", "IN-KL"))
                .thenReturn(new EffectiveChatRules(true, 2000, 30, true));
        when(groupService.canDirectMessage(ASHA_ID, OUTSIDER_ID)).thenReturn(NOT_ALLOWED);
        ChatException notAllowed = catchThrowableOfType(ChatException.class,
                () -> service.openOrCreate(ASHA, OUTSIDER_ID));
        assertThat(notAllowed.getReason()).isEqualTo(Reason.FORBIDDEN);
        assertThat(notAllowed.getCode()).isEqualTo("DM_NOT_ALLOWED");

        when(groupService.canDirectMessage(ASHA_ID, RAVI_ID)).thenReturn(BLOCKED);
        ChatException blocked = catchThrowableOfType(ChatException.class, () -> service.openOrCreate(ASHA, RAVI_ID));
        assertThat(blocked.getReason()).isEqualTo(Reason.FORBIDDEN);
        assertThat(blocked.getCode()).isEqualTo("USER_BLOCKED");

        when(groupService.canDirectMessage(ASHA_ID, RAVI_ID))
                .thenThrow(new GroupServiceException("CanDirectMessage", Status.UNAVAILABLE.asRuntimeException()));
        assertThat(catchThrowableOfType(ChatException.class,
                () -> service.openOrCreate(ASHA, RAVI_ID)).getReason()).isEqualTo(Reason.UNAVAILABLE);

        service.setEnabled(false);
        assertThat(catchThrowableOfType(ChatException.class,
                () -> service.openOrCreate(ASHA, RAVI_ID)).getReason()).isEqualTo(Reason.NOT_FOUND);
    }

    @Test
    void membershipGuardProtectsReadsAndWriteBlocksAndFailsClosed() {
        Pair pair = DirectConversationStore.canonicalPair(ASHA_ID, RAVI_ID);
        when(store.findParticipants(CONV_ID)).thenReturn(Optional.of(pair));

        // Reading stays allowed for participants, refused for non-participants.
        guard.requireMember(CONV_ID, ASHA_ID);
        assertThat(catchThrowableOfType(ChatException.class,
                () -> guard.requireMember(CONV_ID, OUTSIDER_ID)).getReason()).isEqualTo(Reason.FORBIDDEN);
        assertThat(guard.requireMemberAndList(CONV_ID, RAVI_ID)).containsExactlyInAnyOrder(ASHA_ID, RAVI_ID);

        // Writing is rejected when blocked or directMessagesEnabled is false or GroupService unavailable.
        EffectiveChatRules enabled = new EffectiveChatRules(true, 2000, 30, true);
        guard.requireCanWriteDirect(CONV_ID, ASHA_ID, enabled);

        // The other way it is up to Asha, so her setting stops Ravi and not herself.
        when(groupService.canDirectMessage(RAVI_ID, ASHA_ID)).thenReturn(NOT_ALLOWED);
        assertThat(catchThrowableOfType(ChatException.class,
                () -> guard.requireCanWriteDirect(CONV_ID, RAVI_ID, enabled)).getCode()).isEqualTo("DM_NOT_ALLOWED");
        assertThat(guard.isSendRestricted(CONV_ID, RAVI_ID)).isTrue();
        guard.requireCanWriteDirect(CONV_ID, ASHA_ID, enabled);
        assertThat(guard.isSendRestricted(CONV_ID, ASHA_ID)).isFalse();

        when(groupService.canDirectMessage(RAVI_ID, ASHA_ID)).thenReturn(BLOCKED);
        assertThat(catchThrowableOfType(ChatException.class,
                () -> guard.requireCanWriteDirect(CONV_ID, RAVI_ID, enabled)).getCode()).isEqualTo("USER_BLOCKED");

        assertThat(catchThrowableOfType(ChatException.class,
                () -> guard.requireCanWriteDirect(CONV_ID, ASHA_ID,
                        new EffectiveChatRules(true, 2000, 30, false))).getReason()).isEqualTo(Reason.FORBIDDEN);

        when(groupService.canDirectMessage(ASHA_ID, RAVI_ID))
                .thenThrow(new GroupServiceException("CanDirectMessage", Status.UNAVAILABLE.asRuntimeException()));
        assertThat(catchThrowableOfType(ChatException.class,
                () -> guard.requireCanWriteDirect(CONV_ID, ASHA_ID, enabled)).getReason()).isEqualTo(Reason.UNAVAILABLE);
    }

    @Test
    @SuppressWarnings("unchecked")
    void notifiesDirectPeerUnlessBlocked() {
        Pair pair = DirectConversationStore.canonicalPair(ASHA_ID, RAVI_ID);
        when(store.findParticipants(CONV_ID)).thenReturn(Optional.of(pair));
        ChatPresence presence = mock(ChatPresence.class);
        when(presence.onlineUserIds(CONV_ID)).thenReturn(Set.of());
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        ValueOperations<String, String> ops = mock(ValueOperations.class);
        when(redis.opsForValue()).thenReturn(ops);
        when(ops.setIfAbsent(any(), any(), any(Duration.class))).thenReturn(true);

        OfflineMemberNotifier notifier = new OfflineMemberNotifier(
                groupService, presence, redis, Runnable::run, Duration.ofMinutes(10));
        notifier.setDirectConversations(store);

        MessageDto msg = new MessageDto(UUID.randomUUID(), CONV_ID, ASHA_ID, MessageType.TEXT, "Hey!", NOW, false);
        when(groupService.isBlocked(pair.low(), pair.high())).thenReturn(false);
        notifier.messageSent(msg);
        verify(groupService).notifyUsers(eq(List.of(RAVI_ID)), eq(OfflineMemberNotifier.NOTIFICATION_TYPE),
                eq("New direct message"), eq("Hey!"), anyMap());

        when(store.mutedBy(RAVI_ID)).thenReturn(Set.of(CONV_ID));
        notifier.messageSent(msg);
        when(store.mutedBy(RAVI_ID)).thenReturn(Set.of());

        when(groupService.isBlocked(pair.low(), pair.high())).thenReturn(true);
        notifier.messageSent(msg);
        verify(groupService, org.mockito.Mockito.times(1))
                .notifyUsers(any(), any(), any(), any(), anyMap());
    }
}
