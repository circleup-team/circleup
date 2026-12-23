package com.circleup.events.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.circleup.common.security.CurrentUser;
import com.circleup.events.events.EventCallMode;
import com.circleup.events.events.EventCallRequest;
import com.circleup.events.events.EventCallResponse;
import com.circleup.events.events.EventCallService;
import com.circleup.events.events.EventDetails;
import com.circleup.events.events.EventEntity;
import com.circleup.events.events.EventRepository;
import com.circleup.events.events.EventRsvpRepository;
import com.circleup.events.events.EventService;
import com.circleup.events.events.EventStore;
import com.circleup.events.exception.EventException;
import com.circleup.events.exception.EventException.Reason;
import com.circleup.events.grpc.client.CallServiceClient;
import com.circleup.events.grpc.client.CallServiceClient.StartedCall;
import com.circleup.events.grpc.client.CallServiceException;
import com.circleup.events.grpc.client.GroupServiceClient;
import com.circleup.events.grpc.client.GroupServiceException;
import com.circleup.events.reminders.EventReminderRepository;
import com.circleup.events.reminders.ReminderQueue;
import com.circleup.events.rules.EffectiveEventRules;
import com.circleup.events.rules.EventRuleService;
import io.grpc.Status;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.mockito.ArgumentCaptor;
import org.springframework.test.util.ReflectionTestUtils;

class EventCallServiceTest {

    private static final Instant NOW = Instant.parse("2026-12-24T18:00:00Z");
    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID ORGANISER = UUID.randomUUID();
    private static final UUID MEMBER = UUID.randomUUID();
    private static final UUID GROUP_ADMIN = UUID.randomUUID();
    private static final UUID CALL = UUID.randomUUID();
    private static final CurrentUser USER = new CurrentUser(ORGANISER, "USER", "IN-KL", "org-1");
    private static final EventCallRequest CALL_AUDIO = new EventCallRequest(EventCallMode.CALL, null);
    private static final EventCallRequest NOTIFY = new EventCallRequest(EventCallMode.NOTIFY, null);

    private final EventRepository eventRepository = mock(EventRepository.class);
    private final EventRuleService ruleService = mock(EventRuleService.class);
    private final GroupServiceClient groupService = mock(GroupServiceClient.class);
    private final CallServiceClient callService = mock(CallServiceClient.class);
    private final Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);
    private final EventService eventService = new EventService(eventRepository, mock(EventRsvpRepository.class),
            mock(EventReminderRepository.class), mock(ReminderQueue.class), mock(EventStore.class), ruleService,
            groupService, clock);
    private final EventCallService service = new EventCallService(eventService, ruleService, groupService,
            callService, clock);

    private EventEntity event;

    @BeforeEach
    void defaults() {
        when(ruleService.getEffectiveRules("org-1", "IN-KL")).thenReturn(new EffectiveEventRules(true, 20, 3));
        when(groupService.memberRole(GROUP, ORGANISER)).thenReturn(Optional.of("MEMBER"));
        when(groupService.memberRole(GROUP, MEMBER)).thenReturn(Optional.of("MEMBER"));
        when(groupService.memberRole(GROUP, GROUP_ADMIN)).thenReturn(Optional.of("ADMIN"));
        // Started ten minutes ago, ends in an hour: the usual moment to call everyone in.
        event = stored(NOW.minus(10, ChronoUnit.MINUTES), NOW.plus(1, ChronoUnit.HOURS));
    }

    // --- CALL ---

    @Test
    @Tag("TC-EVT-06")
    void startsAnAudioCallForTheEventAsTheOrganiser() {
        StartedCall started = new StartedCall(CALL, GROUP, "AUDIO", "RINGING", ORGANISER, NOW);
        when(callService.startCall(GROUP, ORGANISER, CallServiceClient.Type.AUDIO, event.getId(), "IN-KL", "org-1"))
                .thenReturn(started);

        EventCallResponse response = service.callGroup(USER, event.getId(), CALL_AUDIO);

        assertThat(response.eventId()).isEqualTo(event.getId());
        assertThat(response.mode()).isEqualTo(EventCallMode.CALL);
        assertThat(response.notifiedCount()).isNull();
        assertThat(response.call()).isEqualTo(new EventCallResponse.Call(CALL, GROUP, "AUDIO", "RINGING", ORGANISER,
                NOW));
        // Call Service rings the members; nothing is sent from here.
        verify(groupService).memberRole(GROUP, ORGANISER);
        verify(groupService, org.mockito.Mockito.never()).notifyGroup(any(), anyString(), anyString(), anyString(),
                any(), any());
    }

    @Test
    void aGroupAdminMayStartAVideoCall() {
        CurrentUser admin = new CurrentUser(GROUP_ADMIN, "USER", "IN-KL", null);
        when(ruleService.getEffectiveRules(null, "IN-KL")).thenReturn(new EffectiveEventRules(true, 20, 3));
        when(callService.startCall(GROUP, GROUP_ADMIN, CallServiceClient.Type.VIDEO, event.getId(), "IN-KL", null))
                .thenReturn(new StartedCall(CALL, GROUP, "VIDEO", "RINGING", GROUP_ADMIN, NOW));

        EventCallResponse response = service.callGroup(admin, event.getId(),
                new EventCallRequest(EventCallMode.CALL, EventCallRequest.CallType.VIDEO));

        assertThat(response.call().type()).isEqualTo("VIDEO");
    }

    @Test
    void passesOnCallServicesReasonForARefusal() {
        when(callService.startCall(any(), any(), any(), any(), anyString(), any()))
                .thenThrow(callFailure(Status.PERMISSION_DENIED.withDescription("Calls are turned off")));

        EventException ex = catchThrowableOfType(EventException.class,
                () -> service.callGroup(USER, event.getId(), CALL_AUDIO));

        assertThat(ex.getReason()).isEqualTo(Reason.FORBIDDEN);
        assertThat(ex.getMessage()).isEqualTo("Calls are turned off");
    }

    @Test
    void aRefusalWithoutAReasonGetsAGenericOne() {
        when(callService.startCall(any(), any(), any(), any(), anyString(), any()))
                .thenThrow(callFailure(Status.PERMISSION_DENIED));

        EventException ex = catchThrowableOfType(EventException.class,
                () -> service.callGroup(USER, event.getId(), CALL_AUDIO));

        assertThat(ex.getReason()).isEqualTo(Reason.FORBIDDEN);
        assertThat(ex.getMessage()).isEqualTo("You cannot start a call in this group");
    }

    @Test
    void aGroupWithACallInProgressIsAConflict() {
        when(callService.startCall(any(), any(), any(), any(), anyString(), any()))
                .thenThrow(callFailure(Status.ALREADY_EXISTS.withDescription("call 123 is open")));

        EventException ex = catchThrowableOfType(EventException.class,
                () -> service.callGroup(USER, event.getId(), CALL_AUDIO));

        assertThat(ex.getReason()).isEqualTo(Reason.CONFLICT);
        assertThat(ex.getMessage()).isEqualTo("This group already has a call in progress");
    }

    @ParameterizedTest
    @EnumSource(value = Status.Code.class, names = {"UNAVAILABLE", "DEADLINE_EXCEEDED", "INTERNAL", "INVALID_ARGUMENT"})
    void anyOtherFailureOfCallServiceIsUnavailableWithoutItsDetails(Status.Code code) {
        when(callService.startCall(any(), any(), any(), any(), anyString(), any()))
                .thenThrow(callFailure(Status.fromCode(code).withDescription("livekit at 10.0.0.7 timed out")));

        EventException ex = catchThrowableOfType(EventException.class,
                () -> service.callGroup(USER, event.getId(), CALL_AUDIO));

        assertThat(ex.getReason()).isEqualTo(Reason.UNAVAILABLE);
        assertThat(ex.getMessage()).isEqualTo("Could not reach Call Service. Try again");
    }

    // --- NOTIFY ---

    @Test
    @Tag("TC-EVT-06")
    void notifiesTheOtherMembersWithTheEvent() {
        when(groupService.notifyGroup(eq(GROUP), eq(EventCallService.NOTIFY_CALL), anyString(), anyString(),
                eq(List.of(ORGANISER)), any())).thenReturn(4);

        EventCallResponse response = service.callGroup(USER, event.getId(), NOTIFY);

        assertThat(response).isEqualTo(new EventCallResponse(event.getId(), EventCallMode.NOTIFY, null, 4));
        @SuppressWarnings("unchecked")
        ArgumentCaptor<Map<String, String>> data = ArgumentCaptor.forClass(Map.class);
        verify(groupService).notifyGroup(eq(GROUP), eq(EventCallService.NOTIFY_CALL), eq("Event call"),
                eq("Join now: Game night"), eq(List.of(ORGANISER)), data.capture());
        assertThat(data.getValue())
                .containsEntry("eventId", event.getId().toString())
                .containsEntry("groupId", GROUP.toString())
                .containsEntry("title", "Game night")
                .containsEntry("startsAt", event.getStartsAt().toString())
                .containsEntry("calledBy", ORGANISER.toString());
        verifyNoInteractions(callService);
    }

    @Test
    void aFailedNotificationFailsTheRequest() {
        when(groupService.notifyGroup(any(), anyString(), anyString(), anyString(), any(), any()))
                .thenThrow(new GroupServiceException("NotifyGroup", Status.UNAVAILABLE.asRuntimeException()));

        EventException ex = catchThrowableOfType(EventException.class,
                () -> service.callGroup(USER, event.getId(), NOTIFY));

        assertThat(ex.getReason()).isEqualTo(Reason.UNAVAILABLE);
        assertThat(ex.getMessage()).isEqualTo("Could not reach Group Service. Try again");
    }

    // --- Checks, the same for both modes ---

    @ParameterizedTest
    @EnumSource(EventCallMode.class)
    void refusedWhenEventsAreTurnedOffBeforeAskingAnyone(EventCallMode mode) {
        when(ruleService.getEffectiveRules("org-1", "IN-KL")).thenReturn(new EffectiveEventRules(false, 20, 3));

        EventException ex = catchThrowableOfType(EventException.class,
                () -> service.callGroup(USER, event.getId(), new EventCallRequest(mode, null)));

        assertThat(ex.getReason()).isEqualTo(Reason.FORBIDDEN);
        assertThat(ex.getMessage()).isEqualTo("Events are turned off");
        verifyNoInteractions(groupService, callService);
    }

    @ParameterizedTest
    @EnumSource(EventCallMode.class)
    @Tag("TC-EVT-06")
    void anOrdinaryMemberMayNotCallTheGroup(EventCallMode mode) {
        CurrentUser member = new CurrentUser(MEMBER, "USER", "IN-KL", "org-1");

        EventException ex = catchThrowableOfType(EventException.class,
                () -> service.callGroup(member, event.getId(), new EventCallRequest(mode, null)));

        assertThat(ex.getReason()).isEqualTo(Reason.FORBIDDEN);
        verifyNoInteractions(callService);
    }

    @Test
    void toSomeoneOutsideTheGroupTheEventDoesNotExist() {
        CurrentUser outsider = new CurrentUser(UUID.randomUUID(), "USER", "IN-KL", "org-1");

        EventException ex = catchThrowableOfType(EventException.class,
                () -> service.callGroup(outsider, event.getId(), CALL_AUDIO));

        assertThat(ex.getReason()).isEqualTo(Reason.NOT_FOUND);
        verifyNoInteractions(callService);
    }

    @Test
    void anUnknownEventIsNotFound() {
        EventException ex = catchThrowableOfType(EventException.class,
                () -> service.callGroup(USER, UUID.randomUUID(), CALL_AUDIO));

        assertThat(ex.getReason()).isEqualTo(Reason.NOT_FOUND);
    }

    @ParameterizedTest
    @EnumSource(EventCallMode.class)
    void aCancelledEventCannotCallTheGroup(EventCallMode mode) {
        event.cancel(NOW.minus(1, ChronoUnit.HOURS));

        EventException ex = catchThrowableOfType(EventException.class,
                () -> service.callGroup(USER, event.getId(), new EventCallRequest(mode, null)));

        assertThat(ex.getReason()).isEqualTo(Reason.CONFLICT);
        assertThat(ex.getMessage()).isEqualTo("This event is cancelled");
        verifyNoInteractions(callService);
    }

    @Test
    @Tag("TC-EVT-06")
    void justBeforeEndTheOrganiserCanStillNotifyTheGroup() {
        event = stored(NOW.minus(1, ChronoUnit.HOURS), NOW.plusSeconds(1));
        when(groupService.notifyGroup(any(), anyString(), anyString(), anyString(), any(), any())).thenReturn(2);

        assertThat(service.callGroup(USER, event.getId(), NOTIFY).notifiedCount()).isEqualTo(2);
    }

    @Test
    @Tag("TC-EVT-06")
    void anEventThatIsOverCannotCallTheGroup() {
        event = stored(NOW.minus(3, ChronoUnit.HOURS), NOW);

        EventException ex = catchThrowableOfType(EventException.class,
                () -> service.callGroup(USER, event.getId(), NOTIFY));

        assertThat(ex.getReason()).isEqualTo(Reason.CONFLICT);
        assertThat(ex.getMessage()).isEqualTo("This event is already over");
    }

    @Test
    void anEventThatHasNotStartedMayStillCallTheGroup() {
        event = stored(NOW.plus(1, ChronoUnit.DAYS), null);
        when(groupService.notifyGroup(any(), anyString(), anyString(), anyString(), any(), any())).thenReturn(2);

        assertThat(service.callGroup(USER, event.getId(), NOTIFY).notifiedCount()).isEqualTo(2);
    }

    private EventEntity stored(Instant startsAt, Instant endsAt) {
        EventEntity entity = new EventEntity(GROUP, new EventDetails("Game night", null, null, startsAt, endsAt),
                ORGANISER, NOW.minus(7, ChronoUnit.DAYS));
        ReflectionTestUtils.setField(entity, "id", UUID.randomUUID());
        when(eventRepository.findById(entity.getId())).thenReturn(Optional.of(entity));
        return entity;
    }

    private static CallServiceException callFailure(Status status) {
        return new CallServiceException("StartCall", status.asRuntimeException());
    }
}
