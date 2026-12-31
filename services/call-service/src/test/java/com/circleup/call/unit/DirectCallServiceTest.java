package com.circleup.call.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.circleup.call.calls.CallChatAnnouncer;
import com.circleup.call.calls.CallDetailsDto;
import com.circleup.call.calls.CallDto;
import com.circleup.call.calls.CallEndAnnouncer;
import com.circleup.call.calls.CallEndReason;
import com.circleup.call.calls.CallEntity;
import com.circleup.call.calls.CallLifecycleService;
import com.circleup.call.calls.CallParticipantEntity;
import com.circleup.call.calls.CallPresence;
import com.circleup.call.calls.CallRepository;
import com.circleup.call.calls.CallRingRecorder;
import com.circleup.call.calls.CallScope;
import com.circleup.call.calls.CallService;
import com.circleup.call.calls.CallStateStore;
import com.circleup.call.calls.CallStatus;
import com.circleup.call.calls.CallType;
import com.circleup.call.calls.JoinCallRequest;
import com.circleup.call.calls.JoinCallResponse;
import com.circleup.call.calls.ParticipantDto;
import com.circleup.call.exception.CallException;
import com.circleup.call.grpc.client.GroupServiceClient;
import com.circleup.call.grpc.client.GroupServiceClient.DirectContact;
import com.circleup.call.grpc.client.GroupServiceException;
import com.circleup.call.livekit.LiveKitProperties;
import com.circleup.call.livekit.LiveKitRoomClient;
import com.circleup.call.livekit.LiveKitTokenSigner;
import com.circleup.call.rules.CallRuleService;
import com.circleup.call.rules.EffectiveCallRules;
import com.circleup.common.security.CurrentUser;
import io.grpc.Status;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.test.util.ReflectionTestUtils;
import tools.jackson.databind.json.JsonMapper;

class DirectCallServiceTest {

    private static final UUID CALLER_ID = UUID.randomUUID();
    private static final UUID CALLEE_ID = UUID.randomUUID();
    private static final UUID OUTSIDER_ID = UUID.randomUUID();
    private static final UUID CONV_ID = UUID.randomUUID();
    private static final CurrentUser CALLER = new CurrentUser(CALLER_ID, "USER", "IN-KL", "org-1");
    private static final CurrentUser CALLEE = new CurrentUser(CALLEE_ID, "USER", "IN-KL", "org-1");
    private static final CurrentUser OUTSIDER = new CurrentUser(OUTSIDER_ID, "USER", "IN-KL", "org-1");
    private static final Instant NOW = Instant.parse("2026-12-25T10:00:00Z");

    private final CallRepository callRepository = mock(CallRepository.class);
    private final CallRuleService ruleService = mock(CallRuleService.class);
    private final GroupServiceClient groupService = mock(GroupServiceClient.class);
    private final LiveKitRoomClient liveKit = mock(LiveKitRoomClient.class);
    private final LiveKitProperties liveKitProperties =
            new LiveKitProperties("http://livekit:7880", "wss://lk.example.com", "devkey",
                    "circleup-test-livekit-secret-00000", Duration.ofMinutes(5), Duration.ofSeconds(3),
                    Duration.ofMinutes(10));
    private final CallPresence presence = mock(CallPresence.class);
    private final CallStateStore store = mock(CallStateStore.class);
    private final CallRingRecorder ringRecorder = mock(CallRingRecorder.class);

    private CallService callService;
    private CallLifecycleService lifecycle;

    @BeforeEach
    void setUp() {
        when(ruleService.getEffectiveRules("org-1", "IN-KL"))
                .thenReturn(new EffectiveCallRules(true, 8, 45, true, true));
        when(groupService.canDirectCall(CALLER_ID, CALLEE_ID)).thenReturn(new DirectContact(true, false));
        when(callRepository.findOpenDirectCall(any(), any())).thenReturn(Optional.empty());
        when(callRepository.saveAndFlush(any(CallEntity.class))).thenAnswer(inv -> {
            CallEntity row = inv.getArgument(0);
            if (row.getId() == null) {
                ReflectionTestUtils.setField(row, "id", UUID.randomUUID());
            }
            return row;
        });

        Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);
        callService = new CallService(callRepository, ruleService, groupService, liveKit,
                liveKitProperties, presence, clock);
        callService.setRingRecorder(ringRecorder);

        lifecycle = new CallLifecycleService(
                store,
                callRepository,
                ruleService,
                groupService,
                liveKit,
                new LiveKitTokenSigner("devkey", "circleup-test-livekit-secret-00000",
                        JsonMapper.builder().build(), clock),
                liveKitProperties,
                presence,
                new CallEndAnnouncer(liveKit, groupService, presence),
                clock);
    }

    @Test
    void startsDirectCallWithMaxTwoParticipantsAndRingsOnlyCallee() {
        CallDto call = callService.startDirectCall(CALLER, CALLEE_ID, CallType.VIDEO, CONV_ID);

        assertThat(call.callScope()).isEqualTo(CallScope.DIRECT);
        assertThat(call.groupId()).isNull();
        assertThat(call.targetUserId()).isEqualTo(CALLEE_ID);
        assertThat(call.conversationId()).isEqualTo(CONV_ID);
        assertThat(call.type()).isEqualTo(CallType.VIDEO);

        ArgumentCaptor<CallEntity> saved = ArgumentCaptor.forClass(CallEntity.class);
        verify(callRepository).saveAndFlush(saved.capture());
        CallEntity entity = saved.getValue();
        verify(liveKit).createRoom(entity.getRoomName(), 2, Duration.ofMinutes(5), Map.of(
                "callId", call.callId().toString(),
                "callScope", "DIRECT",
                "targetUserId", CALLEE_ID.toString(),
                "type", "VIDEO"));
        verify(presence).callStarted(call.callId(), Duration.ofMinutes(45));
        verify(groupService).notifyUsers(
                List.of(CALLEE_ID),
                CallService.RING_NOTIFICATION_TYPE,
                "Incoming video call",
                "Tap to answer",
                Map.of(
                        "callId", call.callId().toString(),
                        "callScope", "DIRECT",
                        "targetUserId", CALLEE_ID.toString(),
                        "callType", "VIDEO",
                        "startedBy", CALLER_ID.toString()));
        verify(groupService, never()).notifyGroup(any(), any(), any(), any(), any(), any());
        verify(ringRecorder).callStarted(entity);
    }

    @Test
    void enforcesDirectCallGuardsAndRules() {
        assertThatThrownBy(() -> callService.startDirectCall(CALLER, CALLER_ID, CallType.AUDIO, null))
                .isInstanceOf(IllegalArgumentException.class);

        when(ruleService.getEffectiveRules("org-1", "IN-KL"))
                .thenReturn(new EffectiveCallRules(true, 8, 45, true, false));
        CallException disabledRule = catchThrowableOfType(CallException.class,
                () -> callService.startDirectCall(CALLER, CALLEE_ID, CallType.AUDIO, null));
        assertThat(disabledRule.getReason()).isEqualTo(CallException.Reason.FORBIDDEN);

        when(ruleService.getEffectiveRules("org-1", "IN-KL"))
                .thenReturn(new EffectiveCallRules(true, 8, 45, true, true));
        when(groupService.canDirectCall(CALLER_ID, CALLEE_ID)).thenReturn(new DirectContact(false, false));
        CallException notAllowed = catchThrowableOfType(CallException.class,
                () -> callService.startDirectCall(CALLER, CALLEE_ID, CallType.AUDIO, null));
        assertThat(notAllowed.getReason()).isEqualTo(CallException.Reason.FORBIDDEN);
        assertThat(notAllowed.getCode()).isEqualTo("CALL_NOT_ALLOWED");

        when(groupService.canDirectCall(CALLER_ID, CALLEE_ID)).thenReturn(new DirectContact(false, true));
        CallException blocked = catchThrowableOfType(CallException.class,
                () -> callService.startDirectCall(CALLER, CALLEE_ID, CallType.AUDIO, null));
        assertThat(blocked.getReason()).isEqualTo(CallException.Reason.FORBIDDEN);
        assertThat(blocked.getCode()).isEqualTo("USER_BLOCKED");

        when(groupService.canDirectCall(CALLER_ID, CALLEE_ID))
                .thenThrow(new GroupServiceException("CanDirectCall", Status.UNAVAILABLE.asRuntimeException()));
        CallException unavailable = catchThrowableOfType(CallException.class,
                () -> callService.startDirectCall(CALLER, CALLEE_ID, CallType.AUDIO, null));
        assertThat(unavailable.getReason()).isEqualTo(CallException.Reason.UNAVAILABLE);

        callService.setDirectCallsEnabled(false);
        CallException flagOff = catchThrowableOfType(CallException.class,
                () -> callService.startDirectCall(CALLER, CALLEE_ID, CallType.AUDIO, null));
        assertThat(flagOff.getReason()).isEqualTo(CallException.Reason.NOT_FOUND);
        verifyNoInteractions(liveKit);
    }

    @Test
    void detectsExistingOrRacedDirectCallAsConflict() {
        CallEntity existing = CallEntity.direct(CALLER_ID, CALLEE_ID, null, "call-1", CallType.AUDIO,
                "IN-KL", "org-1", NOW);
        ReflectionTestUtils.setField(existing, "id", UUID.randomUUID());

        when(callRepository.findOpenDirectCall(CALLER_ID, CALLEE_ID)).thenReturn(Optional.of(existing));
        CallException open = catchThrowableOfType(CallException.class,
                () -> callService.startDirectCall(CALLER, CALLEE_ID, CallType.AUDIO, null));
        assertThat(open.getReason()).isEqualTo(CallException.Reason.CONFLICT);

        when(callRepository.findOpenDirectCall(CALLER_ID, CALLEE_ID))
                .thenReturn(Optional.empty(), Optional.of(existing));
        when(callRepository.saveAndFlush(any()))
                .thenThrow(new DataIntegrityViolationException("uk_calls_one_open_direct_pair"));
        CallException raced = catchThrowableOfType(CallException.class,
                () -> callService.startDirectCall(CALLER, CALLEE_ID, CallType.AUDIO, null));
        assertThat(raced.getReason()).isEqualTo(CallException.Reason.CONFLICT);
    }

    @Test
    void onlyDirectCallParticipantsCanReadJoinDeclineLeaveOrEnd() {
        CallEntity call = CallEntity.direct(CALLER_ID, CALLEE_ID, CONV_ID, "call-1", CallType.AUDIO,
                "IN-KL", "org-1", NOW);
        ReflectionTestUtils.setField(call, "id", UUID.randomUUID());
        when(callRepository.findById(call.getId())).thenReturn(Optional.of(call));
        when(store.leave(call.getId(), OUTSIDER_ID, NOW))
                .thenReturn(new CallStateStore.Outcome(call, false, false));

        for (Runnable action : List.<Runnable>of(
                () -> lifecycle.getCall(call.getId(), OUTSIDER_ID),
                () -> lifecycle.join(call.getId(), OUTSIDER, null),
                () -> lifecycle.decline(call.getId(), OUTSIDER_ID),
                () -> lifecycle.leave(call.getId(), OUTSIDER_ID),
                () -> lifecycle.end(call.getId(), OUTSIDER_ID)
        )) {
            CallException refused = catchThrowableOfType(CallException.class, action::run);
            assertThat(refused.getReason()).isEqualTo(CallException.Reason.FORBIDDEN);
        }

        when(store.details(call.getId()))
                .thenReturn(Optional.of(new CallDetailsDto(CallDto.from(call), List.of())));
        assertThat(lifecycle.getCall(call.getId(), CALLEE_ID).call().targetUserId()).isEqualTo(CALLEE_ID);
    }

    @Test
    void calleeJoinEnforcesBlockAndMaxTwoAndCalleeDeclineEndsWithMissedCall() {
        CallEntity call = CallEntity.direct(CALLER_ID, CALLEE_ID, CONV_ID, "call-1", CallType.AUDIO,
                "IN-KL", "org-1", NOW);
        ReflectionTestUtils.setField(call, "id", UUID.randomUUID());
        when(callRepository.findById(call.getId())).thenReturn(Optional.of(call));

        when(groupService.isBlocked(CALLER_ID, CALLEE_ID)).thenReturn(true);
        CallException blockedJoin = catchThrowableOfType(CallException.class,
                () -> lifecycle.join(call.getId(), CALLEE, null));
        assertThat(blockedJoin.getReason()).isEqualTo(CallException.Reason.FORBIDDEN);

        when(groupService.isBlocked(CALLER_ID, CALLEE_ID)).thenReturn(false);
        when(store.join(eq(call.getId()), eq(CALLEE_ID), any(JoinCallRequest.class), eq(2), eq(false), eq(NOW)))
                .thenReturn(new CallStateStore.Joined(call,
                        new CallParticipantEntity(call.getId(), CALLEE_ID, NOW, false, false)));
        JoinCallResponse joined = lifecycle.join(call.getId(), CALLEE, null);
        assertThat(joined.call().callScope()).isEqualTo(CallScope.DIRECT);

        when(store.decline(eq(call.getId()), eq(CALLEE_ID), eq(Set.of(CALLER_ID, CALLEE_ID)), eq(NOW)))
                .thenAnswer(inv -> {
                    call.end(NOW, CallEndReason.EVERYONE_DECLINED, null);
                    return new CallStateStore.Outcome(call, true, true);
                });
        CallDto declined = lifecycle.decline(call.getId(), CALLEE_ID);
        assertThat(declined.endReason()).isEqualTo(CallEndReason.EVERYONE_DECLINED);
        verify(groupService).notifyUsers(
                eq(List.of(CALLER_ID, CALLEE_ID)),
                eq(CallLifecycleService.ENDED_NOTIFICATION_TYPE),
                eq("Call ended"),
                eq("Missed call"),
                anyMap());
    }

    @Test
    void postsMissedCallToDirectConversationWhenNoAnswer() {
        var chat = mock(com.circleup.call.grpc.client.ChatServiceClient.class);
        CallChatAnnouncer announcer = new CallChatAnnouncer(chat);
        CallEntity call = CallEntity.direct(CALLER_ID, CALLEE_ID, CONV_ID, "call-1", CallType.AUDIO,
                "IN-KL", "org-1", NOW);
        ReflectionTestUtils.setField(call, "id", UUID.randomUUID());
        call.end(NOW.plusSeconds(30), CallEndReason.NO_ANSWER, null);

        announcer.callEnded(call);
        verify(chat).postSystemMessage(CONV_ID, "Missed call");
    }
}
