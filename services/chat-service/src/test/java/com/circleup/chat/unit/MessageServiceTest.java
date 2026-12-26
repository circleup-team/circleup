package com.circleup.chat.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import com.circleup.chat.grpc.client.GroupServiceClient;
import com.circleup.chat.grpc.client.GroupServiceException;
import com.circleup.chat.live.ChatEvent;
import com.circleup.chat.live.ChatEventPublisher;
import com.circleup.chat.membership.MembershipGuard;
import com.circleup.chat.messages.AttachmentRequest;
import com.circleup.chat.messages.MessageDto;
import com.circleup.chat.messages.MessageEntity;
import com.circleup.chat.messages.MessageHistoryResponse;
import com.circleup.chat.messages.MessageRepository;
import com.circleup.chat.messages.MessageService;
import com.circleup.chat.messages.MessageType;
import com.circleup.chat.messages.SendRateLimiter;
import com.circleup.chat.messages.SendResult;
import com.circleup.chat.notify.OfflineMemberNotifier;
import com.circleup.chat.reads.ChatReadStore;
import com.circleup.chat.rules.ChatRuleService;
import com.circleup.chat.rules.EffectiveChatRules;
import com.circleup.common.security.CurrentUser;
import io.grpc.Status;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.Pageable;
import org.springframework.test.util.ReflectionTestUtils;

class MessageServiceTest {

    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID USER_ID = UUID.randomUUID();
    private static final CurrentUser USER = new CurrentUser(USER_ID, "USER", "IN-KL", "org-1");
    private static final Instant NOW = Instant.parse("2026-12-24T09:30:00.123456789Z");
    private static final EffectiveChatRules DEFAULTS = new EffectiveChatRules(true, 2000, 30);

    private final MessageRepository repository = mock(MessageRepository.class);
    private final GroupServiceClient groups = mock(GroupServiceClient.class);
    private final ChatRuleService rules = mock(ChatRuleService.class);
    private final SendRateLimiter rateLimiter = mock(SendRateLimiter.class);
    private final ChatReadStore readStore = mock(ChatReadStore.class);
    private final ChatEventPublisher events = mock(ChatEventPublisher.class);
    private final OfflineMemberNotifier notifier = mock(OfflineMemberNotifier.class);
    private final MessageService service = new MessageService(repository, new MembershipGuard(groups), rules,
            rateLimiter, readStore, events, notifier, Clock.fixed(NOW, ZoneOffset.UTC));

    @BeforeEach
    void memberWithDefaultRules() {
        when(groups.isMember(GROUP, USER_ID)).thenReturn(true);
        when(rules.getEffectiveRules("org-1", "IN-KL")).thenReturn(DEFAULTS);
        when(rateLimiter.tryAcquire(any(), any(), anyInt())).thenReturn(true);
        when(repository.saveAndFlush(any())).thenAnswer(call -> withId(call.getArgument(0)));
    }

    @Test
    void postsACardFromItsSenderAndTellsTheOthers() {
        UUID expense = UUID.randomUUID();

        SendResult result = postCard(MessageType.EXPENSE, expense, "  Expense: Dinner ");

        assertThat(result.created()).isTrue();
        assertThat(result.message().type()).isEqualTo(MessageType.EXPENSE);
        assertThat(result.message().senderId()).isEqualTo(USER_ID);
        assertThat(result.message().referenceId()).isEqualTo(expense);
        assertThat(result.message().body()).isEqualTo("Expense: Dinner");
        verify(events).publish(ChatEvent.message(result.message()));
        verify(notifier).messageSent(result.message());
        // Creating an expense is not sending messages.
        verifyNoInteractions(rateLimiter);
    }

    @Test
    void storesAVoiceMessageWithItsLength() {
        UUID recording = UUID.randomUUID();

        MessageDto sent = sendVoice(recording, 4_200).message();

        assertThat(sent.type()).isEqualTo(MessageType.VOICE);
        assertThat(sent.body()).isNull();
        assertThat(sent.attachment().attachmentId()).isEqualTo(recording);
        assertThat(sent.attachment().kind()).isEqualTo("VOICE");
        assertThat(sent.attachment().durationMs()).isEqualTo(4_200);
        assertThat(sent.attachment().thumbnailUrl()).isNull();
        verify(events).publish(ChatEvent.message(sent));
        verify(notifier).messageSent(sent);
    }

    @Test
    void refusesAVoiceMessageWithoutALengthOrOverFiveMinutes() {
        UUID recording = UUID.randomUUID();
        for (Integer duration : new Integer[] {null, 0, -1, MessageService.MAX_VOICE_MS + 1}) {
            assertReason(() -> sendVoice(recording, duration), Reason.BAD_REQUEST);
        }
        ReflectionTestUtils.setField(service, "voiceOn", false);
        assertReason(() -> sendVoice(recording, 4_200), Reason.NOT_FOUND);
        verify(repository, never()).saveAndFlush(any());
    }

    private SendResult sendVoice(UUID recording, Integer durationMs) {
        return service.sendAttachment(USER, GROUP, null, UUID.randomUUID(), null,
                new AttachmentRequest(recording, "VOICE", "voice-message.webm", "audio/webm", 9_000L, durationMs));
    }

    @Test
    void postingACardAgainReturnsTheFirstOne() {
        UUID event = UUID.randomUUID();
        MessageEntity first = withId(MessageEntity.card(GROUP, USER_ID, MessageType.EVENT, event, "Event: Trek", NOW));
        when(repository.findByGroupIdAndTypeAndReferenceId(GROUP, MessageType.EVENT, event))
                .thenReturn(Optional.empty(), Optional.of(first), Optional.of(first));
        doThrow(new DataIntegrityViolationException("uk_messages_reference")).when(repository).saveAndFlush(any());

        for (int attempt = 0; attempt < 2; attempt++) {
            SendResult result = postCard(MessageType.EVENT, event, "Event: Trek");
            assertThat(result.created()).isFalse();
            assertThat(result.message().messageId()).isEqualTo(first.getId());
        }
        verifyNoInteractions(events, notifier);
    }

    @Test
    void refusesACardFromANonMemberWithoutAPreviewOrOfAnotherType() {
        UUID id = UUID.randomUUID();
        for (MessageType type : List.of(MessageType.TEXT, MessageType.SYSTEM, MessageType.POLL)) {
            assertReason(() -> postCard(type, id, "hi"), Reason.BAD_REQUEST);
        }
        assertReason(() -> postCard(MessageType.FILE, id, " "), Reason.BAD_REQUEST);
        assertReason(() -> postCard(MessageType.FILE, id, "x".repeat(301)), Reason.BAD_REQUEST);
        when(groups.isMember(GROUP, USER_ID)).thenReturn(false);
        assertReason(() -> postCard(MessageType.FILE, id, "a.pdf"), Reason.FORBIDDEN);
        verify(repository, never()).saveAndFlush(any());
    }

    @Test
    void cardsFollowTheChatRulesOfTheSender() {
        when(rateLimiter.tryAcquire(GROUP, USER_ID, 30)).thenReturn(false);
        assertReason(() -> postCard(MessageType.PHOTO, UUID.randomUUID(), "Photo"), Reason.TOO_MANY_REQUESTS);

        when(rules.getEffectiveRules("org-1", "IN-KL")).thenReturn(new EffectiveChatRules(false, 2000, 30));
        assertReason(() -> postCard(MessageType.PAYMENT, UUID.randomUUID(), "Payment"), Reason.FORBIDDEN);
        verify(repository, never()).saveAndFlush(any());
    }

    private SendResult postCard(MessageType type, UUID referenceId, String preview) {
        return service.postCard(USER_ID, "org-1", "IN-KL", GROUP, type, referenceId, preview);
    }

    @Test

    @Tag("TC-CHAT-01")
    void storesTheTrimmedMessageAtMicrosecondPrecision() {
        SendResult result = service.send(USER, GROUP, "  hello Goa  \n", null);

        assertThat(result.created()).isTrue();
        assertThat(result.message().body()).isEqualTo("hello Goa");
        assertThat(result.message().groupId()).isEqualTo(GROUP);
        assertThat(result.message().senderId()).isEqualTo(USER_ID);
        assertThat(result.message().type()).isEqualTo(MessageType.TEXT);
        assertThat(result.message().createdAt()).isEqualTo(Instant.parse("2026-12-24T09:30:00.123456Z"));
        assertThat(result.message().deleted()).isFalse();
        verify(rateLimiter).tryAcquire(GROUP, USER_ID, 30);
    }

    @Test
    void refusesAnEmptyMessageBeforeAskingGroupService() {
        for (String body : new String[]{null, "", "   \n\t"}) {
            assertReason(() -> service.send(USER, GROUP, body, null), Reason.BAD_REQUEST);
        }
        verifyNoInteractions(groups, repository);
    }

    @Test

    @Tag("TC-CHAT-01")
    void refusesANonMember() {
        when(groups.isMember(GROUP, USER_ID)).thenReturn(false);

        ChatException ex = assertReason(() -> service.send(USER, GROUP, "hi", null), Reason.FORBIDDEN);

        assertThat(ex.getMessage()).isEqualTo("You are not a member of this group");
        verify(repository, never()).saveAndFlush(any());
    }

    @Test
    void answersUnavailableWhenGroupServiceIsDown() {
        when(groups.isMember(GROUP, USER_ID)).thenThrow(new GroupServiceException(
                "IsMember", Status.UNAVAILABLE.asRuntimeException()));

        assertReason(() -> service.send(USER, GROUP, "hi", null), Reason.UNAVAILABLE);
        assertReason(() -> service.history(USER_ID, GROUP, null, null), Reason.UNAVAILABLE);
    }

    @Test

    @Tag("TC-CHAT-02")
    void refusesWhenChatIsTurnedOff() {
        when(rules.getEffectiveRules("org-1", "IN-KL")).thenReturn(new EffectiveChatRules(false, 2000, 30));

        ChatException ex = assertReason(() -> service.send(USER, GROUP, "hi", null), Reason.FORBIDDEN);

        assertThat(ex.getMessage()).isEqualTo("Chat is turned off");
        verify(repository, never()).saveAndFlush(any());
    }

    @Test

    @Tag("TC-CHAT-02")
    void countsCharactersNotUtf16Units() {
        when(rules.getEffectiveRules("org-1", "IN-KL")).thenReturn(new EffectiveChatRules(true, 3, 30));

        assertThat(service.send(USER, GROUP, "\uD83C\uDF34\uD83C\uDF34\uD83C\uDF34", null).created()).isTrue();
        ChatException ex = assertReason(() -> service.send(USER, GROUP, "abcd", null), Reason.BAD_REQUEST);
        assertThat(ex.getMessage()).isEqualTo("Message must be at most 3 characters");
    }

    @Test

    @Tag("TC-CHAT-02")
    void refusesPastTheRateLimit() {
        when(rateLimiter.tryAcquire(GROUP, USER_ID, 30)).thenReturn(false);

        assertReason(() -> service.send(USER, GROUP, "hi", null), Reason.TOO_MANY_REQUESTS);
        verify(repository, never()).saveAndFlush(any());
    }

    @Test

    @Tag("TC-CHAT-03")
    void aRetryReturnsTheStoredMessageWithoutCountingIt() {
        UUID clientId = UUID.randomUUID();
        MessageEntity stored = withId(MessageEntity.text(GROUP, USER_ID, "hi", clientId, NOW));
        when(repository.findByGroupIdAndSenderIdAndClientMessageId(GROUP, USER_ID, clientId))
                .thenReturn(Optional.of(stored));

        SendResult result = service.send(USER, GROUP, "hi", clientId);

        assertThat(result.created()).isFalse();
        assertThat(result.message().messageId()).isEqualTo(stored.getId());
        verifyNoInteractions(rateLimiter, events, notifier);
        verify(repository, never()).saveAndFlush(any());
    }

    @Test

    @Tag("TC-CHAT-05")
    void aNewMessageGoesLiveNotifiesTheAwayMembersAndCountsAsReadForTheSender() {
        MessageDto sent = service.send(USER, GROUP, "on my way", null).message();

        verify(events).publish(ChatEvent.message(sent));
        verify(notifier).messageSent(sent);
        verify(readStore).advance(GROUP, USER_ID, sent.messageId(), sent.createdAt(), sent.createdAt());
        verify(notifier).chatRead(GROUP, USER_ID);
    }

    @Test
    void aSendIsStoredEvenIfTheReadPositionCannotBeMoved() {
        doThrow(new IllegalStateException("db hiccup")).when(readStore).advance(any(), any(), any(), any(), any());

        SendResult result = service.send(USER, GROUP, "still sent", null);

        assertThat(result.created()).isTrue();
        verify(events).publish(any());
    }

    @Test

    @Tag("TC-CHAT-07")
    void deletesOwnMessageAndTellsTheOpenChats() {
        MessageEntity mine = withId(MessageEntity.text(GROUP, USER_ID, "oops", null, NOW));
        when(repository.findByIdAndGroupId(mine.getId(), GROUP)).thenReturn(Optional.of(mine));

        MessageDto deleted = service.delete(USER_ID, GROUP, mine.getId());

        assertThat(deleted.deleted()).isTrue();
        assertThat(deleted.body()).isNull();
        assertThat(mine.getDeletedBy()).isEqualTo(USER_ID);
        assertThat(mine.getDeletedAt()).isEqualTo(Instant.parse("2026-12-24T09:30:00.123456Z"));
        verify(events).publish(ChatEvent.deleted(deleted));
    }

    @Test

    @Tag("TC-CHAT-07")
    void deletingAgainChangesNothing() {
        MessageEntity mine = withId(MessageEntity.text(GROUP, USER_ID, "oops", null, NOW));
        mine.markDeleted(USER_ID, NOW);
        when(repository.findByIdAndGroupId(mine.getId(), GROUP)).thenReturn(Optional.of(mine));

        assertThat(service.delete(USER_ID, GROUP, mine.getId()).deleted()).isTrue();

        verify(repository, never()).saveAndFlush(any());
        verifyNoInteractions(events);
    }

    @Test

    @Tag("TC-CHAT-07")
    void refusesToDeleteSomeoneElsesOrASystemMessage() {
        MessageEntity theirs = withId(MessageEntity.text(GROUP, UUID.randomUUID(), "mine", null, NOW));
        MessageEntity system = withId(MessageEntity.system(GROUP, "Video call started", NOW));
        when(repository.findByIdAndGroupId(theirs.getId(), GROUP)).thenReturn(Optional.of(theirs));
        when(repository.findByIdAndGroupId(system.getId(), GROUP)).thenReturn(Optional.of(system));

        ChatException ex = assertReason(() -> service.delete(USER_ID, GROUP, theirs.getId()), Reason.FORBIDDEN);
        assertReason(() -> service.delete(USER_ID, GROUP, system.getId()), Reason.FORBIDDEN);

        assertThat(ex.getMessage()).isEqualTo("You can only delete your own messages");
        assertThat(theirs.isDeleted()).isFalse();
        verifyNoInteractions(events);
    }

    @Test

    @Tag("TC-CHAT-07")
    void deleteAnswersNotFoundForAMessageOfAnotherGroupAndForbiddenForANonMember() {
        UUID elsewhere = UUID.randomUUID();
        when(repository.findByIdAndGroupId(elsewhere, GROUP)).thenReturn(Optional.empty());

        assertReason(() -> service.delete(USER_ID, GROUP, elsewhere), Reason.NOT_FOUND);
        assertReason(() -> service.delete(UUID.randomUUID(), GROUP, elsewhere), Reason.FORBIDDEN);
    }

    @Test

    @Tag("TC-CHAT-07")
    void aSystemMessageHasNoSenderGoesLiveAndNotifiesNobody() {
        MessageDto posted = service.postSystemMessage(GROUP, "  Video call started ");

        assertThat(posted.type()).isEqualTo(MessageType.SYSTEM);
        assertThat(posted.senderId()).isNull();
        assertThat(posted.body()).isEqualTo("Video call started");
        verify(events).publish(ChatEvent.message(posted));
        verifyNoInteractions(notifier, groups);
    }

    @Test

    @Tag("TC-CHAT-07")
    void refusesAnEmptyOrTooLongSystemMessage() {
        assertReason(() -> service.postSystemMessage(GROUP, " "), Reason.BAD_REQUEST);
        assertReason(() -> service.postSystemMessage(GROUP, "x".repeat(4001)), Reason.BAD_REQUEST);
        assertThat(service.postSystemMessage(GROUP, "x".repeat(4000)).body()).hasSize(4000);
    }

    @Test

    @Tag("TC-CHAT-03")
    void aRetryThatLosesTheRaceReturnsTheWinner() {
        UUID clientId = UUID.randomUUID();
        MessageEntity winner = withId(MessageEntity.text(GROUP, USER_ID, "hi", clientId, NOW));
        when(repository.findByGroupIdAndSenderIdAndClientMessageId(GROUP, USER_ID, clientId))
                .thenReturn(Optional.empty(), Optional.of(winner));
        doThrow(new DataIntegrityViolationException("duplicate")).when(repository).saveAndFlush(any());

        SendResult result = service.send(USER, GROUP, "hi", clientId);

        assertThat(result.created()).isFalse();
        assertThat(result.message().messageId()).isEqualTo(winner.getId());
    }

    @Test
    void historyRefusesALimitOutOfRangeAndANonMember() {
        assertReason(() -> service.history(USER_ID, GROUP, null, 0), Reason.BAD_REQUEST);
        assertReason(() -> service.history(USER_ID, GROUP, null, 101), Reason.BAD_REQUEST);
        assertReason(() -> service.history(UUID.randomUUID(), GROUP, null, 10), Reason.FORBIDDEN);
    }

    @Test
    void historyRefusesACursorFromAnotherGroup() {
        UUID before = UUID.randomUUID();
        when(repository.findByIdAndGroupId(before, GROUP)).thenReturn(Optional.empty());

        assertReason(() -> service.history(USER_ID, GROUP, before, 10), Reason.BAD_REQUEST);
    }

    @Test
    void historyReturnsOldestFirstAndPointsAtTheNextPage() {
        List<MessageEntity> newestFirst = new ArrayList<>();
        for (int i = 3; i >= 1; i--) {
            newestFirst.add(withId(MessageEntity.text(GROUP, USER_ID, "m" + i, null, NOW.plusSeconds(i))));
        }
        ArgumentCaptor<Pageable> page = ArgumentCaptor.forClass(Pageable.class);
        when(repository.findNewest(eq(GROUP), page.capture())).thenReturn(newestFirst);

        MessageHistoryResponse response = service.history(USER_ID, GROUP, null, 2);

        assertThat(page.getValue().getPageSize()).isEqualTo(3);
        assertThat(response.items()).extracting(m -> m.body()).containsExactly("m2", "m3");
        assertThat(response.hasMore()).isTrue();
        assertThat(response.nextBefore()).isEqualTo(response.items().getFirst().messageId());
    }

    @Test
    void historyHasNoNextPageWhenEverythingFits() {
        when(repository.findNewest(eq(GROUP), any()))
                .thenReturn(List.of(withId(MessageEntity.text(GROUP, USER_ID, "only", null, NOW))));

        MessageHistoryResponse response = service.history(USER_ID, GROUP, null, null);

        assertThat(response.items()).hasSize(1);
        assertThat(response.hasMore()).isFalse();
        assertThat(response.nextBefore()).isNull();
    }

    private static MessageEntity withId(MessageEntity entity) {
        if (entity.getId() == null) {
            ReflectionTestUtils.setField(entity, "id", UUID.randomUUID());
        }
        return entity;
    }

    private static ChatException assertReason(Runnable call, Reason reason) {
        ChatException ex = catchThrowableOfType(ChatException.class, call::run);
        assertThat(ex).as("expected a ChatException").isNotNull();
        assertThat(ex.getReason()).isEqualTo(reason);
        return ex;
    }
}
