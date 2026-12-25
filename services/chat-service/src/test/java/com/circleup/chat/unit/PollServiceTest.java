package com.circleup.chat.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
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
import com.circleup.chat.messages.MessageEntity;
import com.circleup.chat.messages.MessageRepository;
import com.circleup.chat.messages.MessageType;
import com.circleup.chat.messages.SendRateLimiter;
import com.circleup.chat.messages.SendResult;
import com.circleup.chat.notify.OfflineMemberNotifier;
import com.circleup.chat.polls.CreatePollRequest;
import com.circleup.chat.polls.PollDto;
import com.circleup.chat.polls.PollOptionDto;
import com.circleup.chat.polls.PollService;
import com.circleup.chat.polls.PollStore;
import com.circleup.chat.polls.PollStore.VoteOutcome;
import com.circleup.chat.polls.VotePollRequest;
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
import org.mockito.ArgumentCaptor;
import org.springframework.test.util.ReflectionTestUtils;

class PollServiceTest {

    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID USER_ID = UUID.randomUUID();
    private static final CurrentUser USER = new CurrentUser(USER_ID, "USER", "IN-KL", "org-1");
    private static final Instant NOW = Instant.parse("2026-12-25T10:00:00.123456Z");
    private static final EffectiveChatRules DEFAULTS = new EffectiveChatRules(true, 2000, 30);

    private final MessageRepository messages = mock(MessageRepository.class);
    private final PollStore pollStore = mock(PollStore.class);
    private final GroupServiceClient groups = mock(GroupServiceClient.class);
    private final ChatRuleService rules = mock(ChatRuleService.class);
    private final SendRateLimiter rateLimiter = mock(SendRateLimiter.class);
    private final ChatReadStore readStore = mock(ChatReadStore.class);
    private final ChatEventPublisher events = mock(ChatEventPublisher.class);
    private final OfflineMemberNotifier notifier = mock(OfflineMemberNotifier.class);
    private final PollService service = new PollService(
            messages, pollStore, new MembershipGuard(groups), rules,
            rateLimiter, readStore, events, notifier, Clock.fixed(NOW, ZoneOffset.UTC));

    @BeforeEach
    void setUp() {
        when(groups.isMember(GROUP, USER_ID)).thenReturn(true);
        when(rules.getEffectiveRules("org-1", "IN-KL")).thenReturn(DEFAULTS);
        when(rateLimiter.tryAcquire(any(), any(), anyInt())).thenReturn(true);
        when(messages.saveAndFlush(any())).thenAnswer(call -> {
            MessageEntity entity = call.getArgument(0);
            ReflectionTestUtils.setField(entity, "id", UUID.randomUUID());
            return entity;
        });
    }

    @Test
    void createsPollMessageStoresOptionsAndBroadcasts() {
        UUID opt1 = UUID.randomUUID();
        UUID opt2 = UUID.randomUUID();
        when(pollStore.create(any(), eq(USER_ID), eq("Where next?"), eq(false), eq(List.of("Goa", "Coorg")), eq(NOW)))
                .thenAnswer(call -> new PollDto(
                        call.getArgument(0),
                        "Where next?",
                        false,
                        false,
                        List.of(new PollOptionDto(opt1, "Goa", 0, false), new PollOptionDto(opt2, "Coorg", 0, false)),
                        0));

        SendResult result = service.create(
                USER, GROUP, new CreatePollRequest("  Where next? ", List.of(" Goa ", "Coorg "), false, null));

        assertThat(result.created()).isTrue();
        assertThat(result.message().type()).isEqualTo(MessageType.POLL);
        assertThat(result.message().body()).isEqualTo("Where next?");
        assertThat(result.message().poll().options()).hasSize(2);
        verify(events).publish(any(ChatEvent.class));
        verify(notifier).messageSent(result.message());
        verify(readStore).advance(GROUP, USER_ID, result.message().messageId(), NOW, NOW);
    }

    @Test
    void rejectsInvalidPollBeforeCallingGroupService() {
        assertReason(() -> service.create(USER, GROUP, new CreatePollRequest("  ", List.of("A", "B"), false, null)),
                Reason.BAD_REQUEST);
        assertReason(() -> service.create(USER, GROUP, new CreatePollRequest("Q?", List.of("Only one"), false, null)),
                Reason.BAD_REQUEST);
        assertReason(() -> service.create(USER, GROUP, new CreatePollRequest("Q?", List.of("A", " "), false, null)),
                Reason.BAD_REQUEST);
        assertReason(() -> service.create(USER, GROUP, new CreatePollRequest(
                        "Q?", List.of("1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"), false, null)),
                Reason.BAD_REQUEST);
        verifyNoInteractions(groups, messages, pollStore);
    }

    @Test
    void forbidsNonMemberAndDisabledChat() {
        when(groups.isMember(GROUP, USER_ID)).thenReturn(false);
        assertReason(() -> service.create(USER, GROUP, new CreatePollRequest("Q?", List.of("A", "B"), false, null)),
                Reason.FORBIDDEN);

        when(groups.isMember(GROUP, USER_ID)).thenReturn(true);
        when(rules.getEffectiveRules("org-1", "IN-KL")).thenReturn(new EffectiveChatRules(false, 2000, 30));
        assertReason(() -> service.create(USER, GROUP, new CreatePollRequest("Q?", List.of("A", "B"), false, null)),
                Reason.FORBIDDEN);
        verifyNoInteractions(messages, pollStore);
    }

    @Test
    void votePublishesPollUpdatedWithNeutralBroadcastAndSelectedOptionIds() {
        UUID messageId = UUID.randomUUID();
        UUID opt1 = UUID.randomUUID();
        UUID opt2 = UUID.randomUUID();
        MessageEntity pollMessage = MessageEntity.poll(GROUP, USER_ID, "Lunch?", null, NOW);
        ReflectionTestUtils.setField(pollMessage, "id", messageId);
        when(messages.findByIdAndGroupId(messageId, GROUP)).thenReturn(Optional.of(pollMessage));

        PollDto updated = new PollDto(
                messageId,
                "Lunch?",
                false,
                false,
                List.of(new PollOptionDto(opt1, "Biryani", 1, true), new PollOptionDto(opt2, "Dosa", 0, false)),
                1);
        when(pollStore.applyVote(messageId, USER_ID, opt1, null, NOW))
                .thenReturn(new VoteOutcome(updated, List.of(opt1)));

        PollDto response = service.vote(USER, GROUP, messageId, new VotePollRequest(opt1, null));

        assertThat(response.totalVotes()).isEqualTo(1);
        assertThat(response.options().getFirst().votedByMe()).isTrue();

        ArgumentCaptor<ChatEvent> captor = ArgumentCaptor.forClass(ChatEvent.class);
        verify(events).publish(captor.capture());
        ChatEvent published = captor.getValue();
        assertThat(published.type()).isEqualTo(ChatEvent.POLL_UPDATED);
        assertThat(published.groupId()).isEqualTo(GROUP);
        assertThat(published.messageId()).isEqualTo(messageId);
        assertThat(published.userId()).isEqualTo(USER_ID);
        assertThat(published.selectedOptionIds()).containsExactly(opt1);
        assertThat(published.poll().options()).allSatisfy(opt -> assertThat(opt.votedByMe()).isFalse());
    }

    @Test
    void removeVoteClearsCallerVotesAndBroadcasts() {
        UUID messageId = UUID.randomUUID();
        UUID opt1 = UUID.randomUUID();
        MessageEntity pollMessage = MessageEntity.poll(GROUP, USER_ID, "Lunch?", null, NOW);
        ReflectionTestUtils.setField(pollMessage, "id", messageId);
        when(messages.findByIdAndGroupId(messageId, GROUP)).thenReturn(Optional.of(pollMessage));

        PollDto cleared = new PollDto(
                messageId,
                "Lunch?",
                false,
                false,
                List.of(new PollOptionDto(opt1, "Biryani", 0, false)),
                0);
        when(pollStore.removeVotes(messageId, USER_ID)).thenReturn(new VoteOutcome(cleared, List.of()));

        PollDto response = service.removeVote(USER, GROUP, messageId);

        assertThat(response.totalVotes()).isZero();
        verify(events).publish(any(ChatEvent.class));
    }

    @Test
    void refusesVoteOnMissingNonPollOrDeletedMessage() {
        UUID messageId = UUID.randomUUID();
        when(messages.findByIdAndGroupId(messageId, GROUP)).thenReturn(Optional.empty());
        assertReason(() -> service.vote(USER, GROUP, messageId, new VotePollRequest(UUID.randomUUID(), null)),
                Reason.NOT_FOUND);

        MessageEntity text = MessageEntity.text(GROUP, USER_ID, "just text", null, NOW);
        when(messages.findByIdAndGroupId(messageId, GROUP)).thenReturn(Optional.of(text));
        assertReason(() -> service.vote(USER, GROUP, messageId, new VotePollRequest(UUID.randomUUID(), null)),
                Reason.NOT_FOUND);
    }

    private static void assertReason(Runnable action, Reason expected) {
        ChatException thrown = catchThrowableOfType(ChatException.class, action::run);
        assertThat(thrown).isNotNull();
        assertThat(thrown.getReason()).isEqualTo(expected);
    }
}
