package com.circleup.call.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.circleup.call.calls.AdminCallDto;
import com.circleup.call.calls.AdminCallsResponse;
import com.circleup.call.calls.CallChatAnnouncer;
import com.circleup.call.calls.CallDto;
import com.circleup.call.calls.CallEndReason;
import com.circleup.call.calls.CallEntity;
import com.circleup.call.calls.CallPresence;
import com.circleup.call.calls.ActiveCallDto;
import com.circleup.call.calls.CallRepository;
import com.circleup.call.calls.CallService;
import com.circleup.call.calls.CallStatus;
import com.circleup.call.calls.CallType;
import com.circleup.call.calls.StartCallCommand;
import com.circleup.call.exception.CallException;
import com.circleup.call.grpc.client.GroupServiceClient;
import com.circleup.call.grpc.client.GroupServiceException;
import com.circleup.call.livekit.LiveKitException;
import com.circleup.call.livekit.LiveKitProperties;
import com.circleup.call.livekit.LiveKitRoomClient;
import com.circleup.call.rules.CallRuleService;
import com.circleup.call.rules.EffectiveCallRules;
import io.grpc.Status;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.test.util.ReflectionTestUtils;

class CallServiceTest {

    private static final Instant NOW = Instant.parse("2026-12-21T10:15:30Z");
    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID CALLER = UUID.randomUUID();
    private static final EffectiveCallRules DEFAULTS = new EffectiveCallRules(true, 8, 60, true);

    private final CallRepository callRepository = mock(CallRepository.class);
    private final CallRuleService ruleService = mock(CallRuleService.class);
    private final GroupServiceClient groupService = mock(GroupServiceClient.class);
    private final LiveKitRoomClient liveKit = mock(LiveKitRoomClient.class);
    private final CallPresence presence = mock(CallPresence.class);
    private final LiveKitProperties liveKitProperties = new LiveKitProperties(
            "http://livekit:7880", "ws://localhost:7880", "devkey", "x".repeat(32), Duration.ofMinutes(5),
            Duration.ofSeconds(3), Duration.ofMinutes(10));

    private CallService callService;

    @BeforeEach
    void setUp() {
        callService = new CallService(callRepository, ruleService, groupService, liveKit, liveKitProperties, presence,
                Clock.fixed(NOW, ZoneOffset.UTC));
        when(ruleService.getEffectiveRules("org-1", "IN-KL")).thenReturn(DEFAULTS);
        when(groupService.isMember(GROUP, CALLER)).thenReturn(true);
        when(callRepository.findOpenCall(GROUP)).thenReturn(Optional.empty());
        when(callRepository.saveAndFlush(any(CallEntity.class))).thenAnswer(invocation -> {
            CallEntity call = invocation.getArgument(0);
            ReflectionTestUtils.setField(call, "id", UUID.randomUUID());
            return call;
        });
    }

    @Test
    @Tag("TC-CALL-02")
    void startsARingingCallInItsOwnLiveKitRoomAndRingsTheOtherMembers() {
        CallDto call = callService.startCall(command(CallType.VIDEO));

        assertThat(call.callId()).isNotNull();
        assertThat(call.groupId()).isEqualTo(GROUP);
        assertThat(call.type()).isEqualTo(CallType.VIDEO);
        assertThat(call.status()).isEqualTo(CallStatus.RINGING);
        assertThat(call.startedBy()).isEqualTo(CALLER);
        assertThat(call.startedAt()).isEqualTo(NOW);

        ArgumentCaptor<CallEntity> saved = ArgumentCaptor.forClass(CallEntity.class);
        verify(callRepository).saveAndFlush(saved.capture());
        CallEntity row = saved.getValue();
        assertThat(row.getRegion()).isEqualTo("IN-KL");
        assertThat(row.getOrgId()).isEqualTo("org-1");
        assertThat(row.getRoomName()).startsWith("call-");

        verify(liveKit).createRoom(row.getRoomName(), 8, Duration.ofMinutes(5),
                Map.of("callId", call.callId().toString(), "groupId", GROUP.toString(), "type", "VIDEO"));
        verify(groupService).notifyGroup(GROUP, CallService.RING_NOTIFICATION_TYPE, "Incoming video call",
                "Tap to join the group call", List.of(CALLER), Map.of(
                        "callId", call.callId().toString(),
                        "groupId", GROUP.toString(),
                        "callType", "VIDEO",
                        "startedBy", CALLER.toString()));
        verify(presence).callStarted(call.callId(), Duration.ofMinutes(60));
    }

    @Test
    void postsCallStartedIntoTheGroupChat() {
        CallChatAnnouncer chat = mock(CallChatAnnouncer.class);
        callService.setChatAnnouncer(chat);

        callService.startCall(command(CallType.VIDEO));

        ArgumentCaptor<CallEntity> started = ArgumentCaptor.forClass(CallEntity.class);
        verify(chat).callStarted(started.capture());
        assertThat(started.getValue().getGroupId()).isEqualTo(GROUP);
    }

    @Test
    void keepsTheStartTimeToTheMicrosecondsThatPostgresStores() {
        Instant nanos = Instant.parse("2026-12-21T10:15:30.123456789Z");
        callService = new CallService(callRepository, ruleService, groupService, liveKit, liveKitProperties, presence,
                Clock.fixed(nanos, ZoneOffset.UTC));

        assertThat(callService.startCall(command(CallType.AUDIO)).startedAt())
                .isEqualTo(Instant.parse("2026-12-21T10:15:30.123456Z"));
    }

    @Test
    void sizesTheRoomByTheMaxParticipantsRule() {
        when(ruleService.getEffectiveRules("org-1", "IN-KL")).thenReturn(new EffectiveCallRules(true, 3, 60, true));

        callService.startCall(command(CallType.AUDIO));

        verify(liveKit).createRoom(anyString(), eq(3), any(), anyMap());
    }

    @Test
    void putsTheEventIntoTheRingOfACallForAnEvent() {
        UUID event = UUID.randomUUID();

        CallDto call = callService.startCall(
                new StartCallCommand(GROUP, CALLER, CallType.AUDIO, event, "IN-KL", "org-1"));

        assertThat(call.eventId()).isEqualTo(event);
        @SuppressWarnings("unchecked")
        ArgumentCaptor<Map<String, String>> data = ArgumentCaptor.forClass(Map.class);
        verify(groupService).notifyGroup(eq(GROUP), anyString(), eq("Incoming audio call"), anyString(), any(),
                data.capture());
        assertThat(data.getValue()).containsEntry("eventId", event.toString());
    }

    @Test
    @Tag("TC-CALL-02")
    void refusesWhenCallsAreTurnedOff() {
        when(ruleService.getEffectiveRules("org-1", "IN-KL")).thenReturn(new EffectiveCallRules(false, 8, 60, true));

        assertRefused(command(CallType.AUDIO), CallException.Reason.FORBIDDEN, "Calls are turned off");
        verifyNoInteractions(groupService, liveKit);
    }

    @Test
    void refusesVideoWhenOnlyAudioIsAllowedButAcceptsAudio() {
        when(ruleService.getEffectiveRules("org-1", "IN-KL")).thenReturn(new EffectiveCallRules(true, 8, 60, false));

        assertRefused(command(CallType.VIDEO), CallException.Reason.FORBIDDEN,
                "Video calls are not allowed. Start an audio call instead");
        verifyNoInteractions(groupService, liveKit);

        assertThat(callService.startCall(command(CallType.AUDIO)).type()).isEqualTo(CallType.AUDIO);
    }

    @Test
    @Tag("TC-CALL-02")
    void refusesSomeoneWhoIsNotAMember() {
        when(groupService.isMember(GROUP, CALLER)).thenReturn(false);

        assertRefused(command(CallType.AUDIO), CallException.Reason.FORBIDDEN, "You are not a member of this group");
        verify(callRepository, never()).saveAndFlush(any());
        verifyNoInteractions(liveKit);
    }

    @Test
    @Tag("TC-CALL-03")
    void refusesASecondCallWhileOneIsOpen() {
        when(callRepository.findOpenCall(GROUP)).thenReturn(Optional.of(openCall()));

        assertRefused(command(CallType.AUDIO), CallException.Reason.CONFLICT,
                "This group already has a call in progress");
        verify(callRepository, never()).saveAndFlush(any());
        verifyNoInteractions(liveKit);
    }

    @Test
    @Tag("TC-CALL-03")
    void aStartThatLosesTheRaceForTheGroupIsAConflict() {
        // Both starts saw no open call; the other one committed first.
        when(callRepository.findOpenCall(GROUP)).thenReturn(Optional.empty(), Optional.of(openCall()));
        when(callRepository.saveAndFlush(any(CallEntity.class)))
                .thenThrow(new DataIntegrityViolationException("uk_calls_one_open_per_group"));

        assertRefused(command(CallType.AUDIO), CallException.Reason.CONFLICT,
                "This group already has a call in progress");
        verifyNoInteractions(liveKit);
    }

    @Test
    void anyOtherDatabaseErrorIsNotPassedOffAsAConflict() {
        when(callRepository.saveAndFlush(any(CallEntity.class)))
                .thenThrow(new DataIntegrityViolationException("something else"));

        assertThatThrownBy(() -> callService.startCall(command(CallType.AUDIO)))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    @Tag("TC-CALL-03")
    void endsTheCallAgainWhenLiveKitCannotCreateTheRoom() {
        doThrow(new LiveKitException("connection refused", null))
                .when(liveKit).createRoom(anyString(), anyInt(), any(), anyMap());

        assertRefused(command(CallType.AUDIO), CallException.Reason.UNAVAILABLE,
                "Could not reach the call server. Try again");

        ArgumentCaptor<CallEntity> ended = ArgumentCaptor.forClass(CallEntity.class);
        verify(callRepository).save(ended.capture());
        assertThat(ended.getValue().getStatus()).isEqualTo(CallStatus.ENDED);
        assertThat(ended.getValue().getEndedAt()).isEqualTo(NOW);
        assertThat(ended.getValue().getEndReason()).isEqualTo(CallEndReason.ROOM_FAILED);
        verify(groupService, never()).notifyGroup(any(), any(), any(), any(), any(), any());
        verifyNoInteractions(presence);
    }

    @Test
    void answersUnavailableWhenMembershipCannotBeChecked() {
        when(groupService.isMember(GROUP, CALLER))
                .thenThrow(new GroupServiceException("IsMember", Status.UNAVAILABLE.asRuntimeException()));

        assertRefused(command(CallType.AUDIO), CallException.Reason.UNAVAILABLE,
                "Could not reach Group Service. Try again");
        verifyNoInteractions(liveKit);
    }

    @Test
    void theCallStandsWhenRingingFails() {
        when(groupService.notifyGroup(any(), any(), any(), any(), any(), any()))
                .thenThrow(new GroupServiceException("NotifyGroup", Status.DEADLINE_EXCEEDED.asRuntimeException()));

        CallDto call = callService.startCall(command(CallType.AUDIO));

        assertThat(call.status()).isEqualTo(CallStatus.RINGING);
        verify(callRepository, never()).save(any());
    }

    @Test
    void returnsTheOpenCallOnlyToMembers() {
        CallEntity open = openCall();
        when(callRepository.findOpenCall(GROUP)).thenReturn(Optional.of(open));

        UUID anna = UUID.randomUUID();
        when(presence.participantIds(open.getId())).thenReturn(List.of(CALLER, anna));

        assertThat(callService.getActiveCall(GROUP, CALLER))
                .contains(ActiveCallDto.of(CallDto.from(open), List.of(CALLER, anna)));
        assertThat(callService.findOpenCall(GROUP)).contains(CallDto.from(open));

        UUID stranger = UUID.randomUUID();
        when(groupService.isMember(GROUP, stranger)).thenReturn(false);
        CallException ex = catchThrowableOfType(CallException.class, () -> callService.getActiveCall(GROUP, stranger));
        assertThat(ex.getReason()).isEqualTo(CallException.Reason.FORBIDDEN);
    }

    @Test
    void listsEveryOpenCallNewestFirstWithItsParticipantsForAdmins() {
        CallEntity ringing = openCall();
        CallEntity active = new CallEntity(UUID.randomUUID(), "call-other", CallType.AUDIO, CALLER, "EU", "org-9",
                null, NOW.minusSeconds(300));
        ReflectionTestUtils.setField(active, "id", UUID.randomUUID());
        active.answer();
        UUID anna = UUID.randomUUID();
        when(callRepository.findByStatusNot(eq(CallStatus.ENDED), any(Pageable.class)))
                .thenReturn(List.of(ringing, active));
        when(callRepository.countByStatusNot(CallStatus.ENDED)).thenReturn(7L);
        when(presence.participantIds(ringing.getId())).thenReturn(List.of());
        when(presence.participantIds(active.getId())).thenReturn(List.of(CALLER, anna));

        AdminCallsResponse response = callService.listOpenCalls(50);

        assertThat(response.total()).isEqualTo(7);
        assertThat(response.items()).containsExactly(
                AdminCallDto.of(ringing, List.of()),
                AdminCallDto.of(active, List.of(CALLER, anna)));
        AdminCallDto second = response.items().get(1);
        assertThat(second.status()).isEqualTo(CallStatus.ACTIVE);
        assertThat(second.region()).isEqualTo("EU");
        assertThat(second.orgId()).isEqualTo("org-9");

        ArgumentCaptor<Pageable> page = ArgumentCaptor.forClass(Pageable.class);
        verify(callRepository).findByStatusNot(eq(CallStatus.ENDED), page.capture());
        assertThat(page.getValue().getPageNumber()).isZero();
        assertThat(page.getValue().getPageSize()).isEqualTo(50);
        assertThat(page.getValue().getSort())
                .isEqualTo(Sort.by(Sort.Order.desc("startedAt"), Sort.Order.asc("id")));
        verifyNoInteractions(groupService);
    }

    @Test
    void bringsTheAdminListLimitIntoRange() {
        when(callRepository.findByStatusNot(eq(CallStatus.ENDED), any(Pageable.class))).thenReturn(List.of());

        callService.listOpenCalls(0);
        callService.listOpenCalls(10_000);

        ArgumentCaptor<Pageable> pages = ArgumentCaptor.forClass(Pageable.class);
        verify(callRepository, times(2)).findByStatusNot(eq(CallStatus.ENDED), pages.capture());
        assertThat(pages.getAllValues()).extracting(Pageable::getPageSize)
                .containsExactly(1, CallService.MAX_ADMIN_CALLS);
    }

    @Test
    void aCommandNeedsAGroupACallerATypeAndARegion() {
        assertThatThrownBy(() -> new StartCallCommand(null, CALLER, CallType.AUDIO, null, "IN-KL", null))
                .isInstanceOf(IllegalArgumentException.class).hasMessage("groupId is required");
        assertThatThrownBy(() -> new StartCallCommand(GROUP, null, CallType.AUDIO, null, "IN-KL", null))
                .isInstanceOf(IllegalArgumentException.class).hasMessage("startedBy is required");
        assertThatThrownBy(() -> new StartCallCommand(GROUP, CALLER, null, null, "IN-KL", null))
                .isInstanceOf(IllegalArgumentException.class).hasMessage("type is required");
        assertThatThrownBy(() -> new StartCallCommand(GROUP, CALLER, CallType.AUDIO, null, " ", null))
                .isInstanceOf(IllegalArgumentException.class).hasMessage("region is required");
        assertThat(new StartCallCommand(GROUP, CALLER, CallType.AUDIO, null, " IN-KL ", " ").orgId()).isNull();
    }

    private static StartCallCommand command(CallType type) {
        return new StartCallCommand(GROUP, CALLER, type, null, "IN-KL", "org-1");
    }

    private void assertRefused(StartCallCommand command, CallException.Reason reason, String message) {
        CallException ex = catchThrowableOfType(CallException.class, () -> callService.startCall(command));
        assertThat(ex).as("expected a CallException").isNotNull();
        assertThat(ex.getReason()).isEqualTo(reason);
        assertThat(ex.getMessage()).isEqualTo(message);
    }

    private static CallEntity openCall() {
        CallEntity call = new CallEntity(GROUP, "call-existing", CallType.VIDEO, UUID.randomUUID(), "IN-KL", null,
                null, NOW.minusSeconds(30));
        ReflectionTestUtils.setField(call, "id", UUID.randomUUID());
        return call;
    }
}
