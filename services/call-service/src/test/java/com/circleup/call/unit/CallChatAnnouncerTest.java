package com.circleup.call.unit;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.call.calls.CallChatAnnouncer;
import com.circleup.call.calls.CallEndReason;
import com.circleup.call.calls.CallEntity;
import com.circleup.call.calls.CallParticipantEntity;
import com.circleup.call.calls.CallParticipantRepository;
import com.circleup.call.calls.CallType;
import com.circleup.call.grpc.client.ChatServiceClient;
import com.circleup.proto.chat.v1.CallOutcome;
import io.grpc.Status;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

class CallChatAnnouncerTest {

    private static final UUID GROUP = UUID.randomUUID();
    private static final Instant NOW = Instant.parse("2026-12-24T10:00:00Z");

    private final ChatServiceClient chat = mock(ChatServiceClient.class);
    private final CallChatAnnouncer announcer = new CallChatAnnouncer(chat);

    @Test

    @Tag("TC-CHAT-07")
    void postsWhichKindOfCallStarted() {
        announcer.callStarted(call(CallType.VIDEO));
        announcer.callStarted(call(CallType.AUDIO));

        verify(chat).postSystemMessage(GROUP, "Video call started");
        verify(chat).postSystemMessage(GROUP, "Audio call started");
    }

    @Test

    @Tag("TC-CHAT-07")
    void postsHowTheCallEnded() {
        CallEntity unanswered = call(CallType.AUDIO);
        unanswered.end(NOW.plusSeconds(30), CallEndReason.NO_ANSWER, null);

        announcer.callEnded(unanswered);

        verify(chat).postSystemMessage(GROUP, "Nobody answered the group call");
    }

    @Test
    void aChatThatCannotBeReachedDoesNotFailTheCall() {
        doThrow(Status.UNAVAILABLE.asRuntimeException()).when(chat).postSystemMessage(any(), any());

        assertThatCode(() -> announcer.callStarted(call(CallType.VIDEO))).doesNotThrowAnyException();
    }

    @Test
    void withoutChatServiceNothingIsPosted() {
        assertThatCode(() -> CallChatAnnouncer.NOOP.callStarted(call(CallType.VIDEO))).doesNotThrowAnyException();
    }

    @Test
    void postsDirectCallDurationAndMissedCallInsteadOfStartLine() {
        CallEntity missedDirect = CallEntity.direct(UUID.randomUUID(), UUID.randomUUID(), GROUP, "call-d1",
                CallType.AUDIO, "IN-KL", "org-1", NOW);
        announcer.callStarted(missedDirect);
        org.mockito.Mockito.verifyNoInteractions(chat);

        missedDirect.end(NOW.plusSeconds(30), CallEndReason.NO_ANSWER, null);
        announcer.callEnded(missedDirect);
        verify(chat).postSystemMessage(GROUP, "Missed call");

        UUID caller = UUID.randomUUID();
        UUID callee = UUID.randomUUID();
        CallEntity finishedDirect = CallEntity.direct(caller, callee, null, "call-d2",
                CallType.VIDEO, "IN-KL", "org-1", NOW);
        finishedDirect.end(NOW.plusSeconds(240), CallEndReason.ENDED_BY_USER, caller);
        announcer.callEnded(finishedDirect);
        verify(chat).postDirectCallSystemMessage(caller, callee, "Call, 4 min");
    }

    @Test
    void postsADirectCallWithHowItWent() {
        CallParticipantRepository participants = mock(CallParticipantRepository.class);
        CallChatAnnouncer messages = new CallChatAnnouncer(chat, participants);
        UUID caller = UUID.randomUUID();
        UUID callee = UUID.randomUUID();

        CallEntity answered = direct(caller, callee, CallType.VIDEO);
        when(participants.findFirstByCallIdAndUserIdOrderByJoinedAtAsc(answered.getId(), callee)).thenReturn(
                Optional.of(new CallParticipantEntity(answered.getId(), callee, NOW.plusSeconds(10), false, true)));
        answered.end(NOW.plusSeconds(250), CallEndReason.ENDED_BY_USER, callee);
        messages.callEnded(answered);
        verify(chat).postDirectCall(answered.getId(), caller, callee, true,
                CallOutcome.CALL_OUTCOME_ANSWERED, 240, "Call, 4 min");

        CallEntity missed = direct(caller, callee, CallType.AUDIO);
        missed.end(NOW.plusSeconds(30), CallEndReason.NO_ANSWER, null);
        messages.callEnded(missed);
        verify(chat).postDirectCall(missed.getId(), caller, callee, false,
                CallOutcome.CALL_OUTCOME_MISSED, 0, "Missed call");

        CallEntity declined = direct(caller, callee, CallType.AUDIO);
        declined.end(NOW.plusSeconds(5), CallEndReason.EVERYONE_DECLINED, null);
        messages.callEnded(declined);
        verify(chat).postDirectCall(declined.getId(), caller, callee, false,
                CallOutcome.CALL_OUTCOME_DECLINED, 0, "Declined call");

        CallEntity cancelled = direct(caller, callee, CallType.AUDIO);
        cancelled.end(NOW.plusSeconds(5), CallEndReason.ENDED_BY_USER, caller);
        doThrow(Status.UNAVAILABLE.asRuntimeException()).when(chat)
                .postDirectCall(any(), any(), any(), anyBoolean(), any(), anyInt(), any());
        assertThatCode(() -> messages.callEnded(cancelled)).doesNotThrowAnyException();
        verify(chat).postDirectCall(cancelled.getId(), caller, callee, false,
                CallOutcome.CALL_OUTCOME_CANCELLED, 0, "Cancelled call");
    }

    private static CallEntity direct(UUID caller, UUID callee, CallType type) {
        CallEntity call = CallEntity.direct(caller, callee, GROUP, "call-d", type, "IN-KL", "org-1", NOW);
        ReflectionTestUtils.setField(call, "id", UUID.randomUUID());
        return call;
    }

    private static CallEntity call(CallType type) {
        return new CallEntity(GROUP, "call-x", type, UUID.randomUUID(), "IN-KL", null, null, NOW);
    }
}
