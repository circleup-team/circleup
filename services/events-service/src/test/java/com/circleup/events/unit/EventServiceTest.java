package com.circleup.events.unit;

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

import com.circleup.common.security.CurrentUser;
import com.circleup.events.events.EventChatCards;
import com.circleup.events.events.EventDetails;
import com.circleup.events.events.EventDto;
import com.circleup.events.events.EventEntity;
import com.circleup.events.events.EventRepository;
import com.circleup.events.events.EventRequest;
import com.circleup.events.events.EventRsvpRepository;
import com.circleup.events.events.EventService;
import com.circleup.events.events.EventStore;
import com.circleup.events.events.RsvpCounts;
import com.circleup.events.events.RsvpResponse;
import com.circleup.events.exception.EventException;
import com.circleup.events.exception.EventException.Reason;
import com.circleup.events.grpc.client.ChatServiceClient;
import com.circleup.events.grpc.client.ConversationClient;
import com.circleup.events.grpc.client.GroupServiceClient;
import com.circleup.events.grpc.client.GroupServiceException;
import com.circleup.events.reminders.EventReminderEntity;
import com.circleup.events.reminders.EventReminderRepository;
import com.circleup.events.reminders.ReminderDto;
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
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.test.util.ReflectionTestUtils;

class EventServiceTest {

    private static final Instant NOW = Instant.parse("2026-12-22T10:15:30.123456789Z");
    private static final Instant NOW_MICROS = NOW.truncatedTo(ChronoUnit.MICROS);
    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID ORGANISER = UUID.randomUUID();
    private static final UUID MEMBER = UUID.randomUUID();
    private static final CurrentUser USER = new CurrentUser(ORGANISER, "USER", "IN-KL", "org-1");
    private static final Instant TOMORROW = Instant.parse("2026-12-23T18:00:00Z");

    private final EventRepository eventRepository = mock(EventRepository.class);
    private final EventRsvpRepository rsvpRepository = mock(EventRsvpRepository.class);
    private final EventReminderRepository reminderRepository = mock(EventReminderRepository.class);
    private final ReminderQueue reminderQueue = mock(ReminderQueue.class);
    private final EventStore store = mock(EventStore.class);
    private final EventRuleService ruleService = mock(EventRuleService.class);
    private final GroupServiceClient groupService = mock(GroupServiceClient.class);
    private final EventService service = new EventService(eventRepository, rsvpRepository, reminderRepository,
            reminderQueue, store, ruleService, groupService, Clock.fixed(NOW, ZoneOffset.UTC));

    @BeforeEach
    void defaults() {
        when(ruleService.getEffectiveRules("org-1", "IN-KL")).thenReturn(new EffectiveEventRules(true, 20, 3));
        when(groupService.memberRole(GROUP, ORGANISER)).thenReturn(Optional.of("MEMBER"));
        when(groupService.memberRole(GROUP, MEMBER)).thenReturn(Optional.of("MEMBER"));
        when(groupService.memberRole(eq(GROUP), eq(UUID.fromString("00000000-0000-0000-0000-00000000000a"))))
                .thenReturn(Optional.of("ADMIN"));
    }

    // --- Create ---

    @Test
    @Tag("TC-EVT-02")
    void createsWithTheOrganisersLimitAndTellsTheOtherMembers() {
        when(ruleService.getEffectiveRules("org-1", "IN-KL")).thenReturn(new EffectiveEventRules(true, 7, 3));
        EventEntity saved = event(ORGANISER, TOMORROW);
        when(store.create(eq(GROUP), any(), eq(ORGANISER), eq(7), eq(NOW_MICROS))).thenReturn(saved);

        EventDto dto = service.createEvent(USER, GROUP,
                new EventRequest(" Picnic ", " ", " Park ", TOMORROW.plusNanos(999), null));

        ArgumentCaptor<EventDetails> details = ArgumentCaptor.forClass(EventDetails.class);
        verify(store).create(eq(GROUP), details.capture(), eq(ORGANISER), eq(7), eq(NOW_MICROS));
        assertThat(details.getValue()).isEqualTo(new EventDetails("Picnic", null, "Park", TOMORROW, null));
        assertThat(dto.eventId()).isEqualTo(saved.getId());
        assertThat(dto.rsvpCounts()).isEqualTo(RsvpCounts.NONE);

        @SuppressWarnings("unchecked")
        ArgumentCaptor<Map<String, String>> data = ArgumentCaptor.forClass(Map.class);
        verify(groupService).notifyGroup(eq(GROUP), eq(EventService.NOTIFY_CREATED), eq("New event"),
                eq("New event: Picnic"), eq(List.of(ORGANISER)), data.capture());
        assertThat(data.getValue()).containsEntry("eventId", saved.getId().toString())
                .containsEntry("groupId", GROUP.toString()).containsEntry("startsAt", TOMORROW.toString());
    }

    @Test
    void showsNewAndChangedEventsInTheChatAndSurvivesAChatThatIsDown() {
        ChatServiceClient chat = mock(ChatServiceClient.class);
        service.setChatCards(new EventChatCards(chat));
        EventEntity saved = event(ORGANISER, TOMORROW);
        when(store.create(any(), any(), any(), anyInt(), any())).thenReturn(saved);

        service.createEvent(USER, GROUP, request(TOMORROW));
        verify(chat).postEventCard(GROUP, saved.getId(), "Event: Picnic", USER);

        when(eventRepository.findById(saved.getId())).thenReturn(Optional.of(saved));
        doThrow(Status.UNAVAILABLE.asRuntimeException()).when(chat).eventCardsChanged(GROUP);
        service.answer(saved.getId(), MEMBER, RsvpResponse.GOING);
        verify(chat).eventCardsChanged(GROUP);
    }

    @Test
    void refusesNewEventsInADirectChatWhereOneBlockedTheOther() {
        when(groupService.memberRole(GROUP, ORGANISER)).thenReturn(Optional.of(ConversationClient.ROLE_DIRECT_READ_ONLY));

        EventException ex = catchThrowableOfType(EventException.class,
                () -> service.createEvent(USER, GROUP, request(TOMORROW)));

        assertThat(ex.getReason()).isEqualTo(Reason.FORBIDDEN);
        verifyNoInteractions(store);
    }

    @Test
    void refusesWhenEventsAreTurnedOffBeforeAskingGroupService() {
        when(ruleService.getEffectiveRules("org-1", "IN-KL")).thenReturn(new EffectiveEventRules(false, 20, 3));

        EventException ex = catchThrowableOfType(EventException.class,
                () -> service.createEvent(USER, GROUP, request(TOMORROW)));

        assertThat(ex.getReason()).isEqualTo(Reason.FORBIDDEN);
        assertThat(ex.getMessage()).isEqualTo("Events are turned off");
        verifyNoInteractions(groupService, store);
    }

    @Test
    @Tag("TC-EVT-02")
    void refusesSomeoneOutsideTheGroup() {
        when(groupService.memberRole(GROUP, ORGANISER)).thenReturn(Optional.empty());

        EventException ex = catchThrowableOfType(EventException.class,
                () -> service.createEvent(USER, GROUP, request(TOMORROW)));

        assertThat(ex.getReason()).isEqualTo(Reason.FORBIDDEN);
        assertThat(ex.getMessage()).isEqualTo("You are not a member of this group");
        verifyNoInteractions(store);
    }

    @Test
    void answersUnavailableWhenMembershipCannotBeChecked() {
        when(groupService.memberRole(GROUP, ORGANISER)).thenThrow(
                new GroupServiceException("IsMember", Status.UNAVAILABLE.asRuntimeException()));

        EventException ex = catchThrowableOfType(EventException.class,
                () -> service.createEvent(USER, GROUP, request(TOMORROW)));

        assertThat(ex.getReason()).isEqualTo(Reason.UNAVAILABLE);
        verifyNoInteractions(store);
    }

    @Test
    void aFailedNotificationDoesNotFailTheCreation() {
        when(store.create(any(), any(), any(), anyInt(), any())).thenReturn(event(ORGANISER, TOMORROW));
        when(groupService.notifyGroup(any(), anyString(), anyString(), anyString(), any(), anyMap())).thenThrow(
                new GroupServiceException("NotifyGroup", Status.DEADLINE_EXCEEDED.asRuntimeException()));

        assertThat(service.createEvent(USER, GROUP, request(TOMORROW))).isNotNull();
    }

    @Test
    @Tag("TC-EVT-02")
    void checksTheTimes() {
        assertThatThrownBy(() -> service.createEvent(USER, GROUP, request(NOW)))
                .isInstanceOf(IllegalArgumentException.class).hasMessage("startsAt must be in the future");
        assertThatThrownBy(() -> service.createEvent(USER, GROUP,
                new EventRequest("x", null, null, TOMORROW, TOMORROW.minusSeconds(1))))
                .isInstanceOf(IllegalArgumentException.class).hasMessage("endsAt must be after startsAt");
        assertThatThrownBy(() -> service.createEvent(USER, GROUP, new EventRequest("  ", null, null, TOMORROW, null)))
                .isInstanceOf(IllegalArgumentException.class).hasMessage("title is required");
        verifyNoInteractions(store);
    }

    // --- Read ---

    @Test
    void anEventInAGroupTheUserIsNotInIsNotFound() {
        EventEntity event = event(ORGANISER, TOMORROW);
        UUID outsider = UUID.randomUUID();
        when(eventRepository.findById(event.getId())).thenReturn(Optional.of(event));
        when(groupService.memberRole(GROUP, outsider)).thenReturn(Optional.empty());

        EventException ex = catchThrowableOfType(EventException.class,
                () -> service.getEvent(event.getId(), outsider));

        assertThat(ex.getReason()).isEqualTo(Reason.NOT_FOUND);
        assertThat(ex.getMessage()).isEqualTo("Event not found");
    }

    @Test
    @Tag("TC-EVT-04")
    void addsTheCountsAndTheViewersOwnAnswer() {
        EventEntity event = event(ORGANISER, TOMORROW);
        when(eventRepository.findById(event.getId())).thenReturn(Optional.of(event));
        when(rsvpRepository.countByResponse(List.of(event.getId()))).thenReturn(List.of(
                row(event.getId(), RsvpResponse.GOING, 4), row(event.getId(), RsvpResponse.NOT_GOING, 2)));

        EventDto dto = service.getEvent(event.getId(), MEMBER);

        assertThat(dto.rsvpCounts()).isEqualTo(new RsvpCounts(4, 0, 2));
        assertThat(dto.myRsvp()).isNull();
    }

    @ParameterizedTest
    @ValueSource(strings = {"soon", ""})
    void refusesAnUnknownListKind(String when) {
        assertThatThrownBy(() -> service.listGroupEvents(GROUP, MEMBER, when, 0, 20))
                .isInstanceOf(IllegalArgumentException.class).hasMessage("when must be upcoming or past");
    }

    @Test
    void limitsThePageSize() {
        assertThatThrownBy(() -> service.listGroupEvents(GROUP, MEMBER, "upcoming", 0, 101))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.listMyUpcomingEvents(MEMBER, -1, 20))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.listMyUpcomingEvents(MEMBER, 0, 0))
                .isInstanceOf(IllegalArgumentException.class);
    }

    // --- Edit, cancel, delete ---

    @Test
    @Tag("TC-EVT-03")
    void aPlainMemberMayNotChangeSomeoneElsesEvent() {
        EventEntity event = event(ORGANISER, TOMORROW);
        when(eventRepository.findById(event.getId())).thenReturn(Optional.of(event));

        assertThat(catchThrowableOfType(EventException.class,
                () -> service.updateEvent(event.getId(), MEMBER, request(TOMORROW))).getReason())
                .isEqualTo(Reason.FORBIDDEN);
        assertThat(catchThrowableOfType(EventException.class,
                () -> service.cancelEvent(event.getId(), MEMBER)).getMessage())
                .isEqualTo("Only the organiser or a group admin can change this event");
        assertThat(catchThrowableOfType(EventException.class,
                () -> service.deleteEvent(event.getId(), MEMBER)).getReason()).isEqualTo(Reason.FORBIDDEN);
        verifyNoInteractions(store);
    }

    @Test
    @Tag("TC-EVT-03")
    void aGroupAdminOrOwnerMayCancelAnyEvent() {
        UUID admin = UUID.fromString("00000000-0000-0000-0000-00000000000a");
        UUID owner = UUID.randomUUID();
        when(groupService.memberRole(GROUP, owner)).thenReturn(Optional.of("OWNER"));
        EventEntity event = event(ORGANISER, TOMORROW);
        when(eventRepository.findById(event.getId())).thenReturn(Optional.of(event));
        when(store.cancel(event.getId(), NOW_MICROS)).thenReturn(event);

        service.cancelEvent(event.getId(), admin);
        service.cancelEvent(event.getId(), owner);

        verify(groupService).notifyGroup(eq(GROUP), eq(EventService.NOTIFY_CANCELLED), anyString(), anyString(),
                eq(List.of(admin)), anyMap());
        verify(groupService).notifyGroup(eq(GROUP), eq(EventService.NOTIFY_CANCELLED), anyString(), anyString(),
                eq(List.of(owner)), anyMap());
    }

    @Test
    void deletingAnEventThatIsOverTellsNobody() {
        EventEntity over = event(ORGANISER, NOW.minus(2, ChronoUnit.DAYS));
        when(eventRepository.findById(over.getId())).thenReturn(Optional.of(over));
        when(store.delete(over.getId())).thenReturn(over);

        service.deleteEvent(over.getId(), ORGANISER);

        verify(store).delete(over.getId());
        verify(groupService, never()).notifyGroup(any(), anyString(), anyString(), anyString(), any(), anyMap());
    }

    @Test
    @Tag("TC-EVT-03")
    void theOrganiserMayEditTheirEvent() {
        EventEntity event = event(ORGANISER, TOMORROW);
        when(eventRepository.findById(event.getId())).thenReturn(Optional.of(event));
        when(store.update(eq(event.getId()), any(), eq(NOW_MICROS))).thenReturn(event);

        service.updateEvent(event.getId(), ORGANISER, request(TOMORROW));

        verify(store).update(event.getId(), new EventDetails("Picnic", null, null, TOMORROW, null), NOW_MICROS);
        verify(groupService).notifyGroup(eq(GROUP), eq(EventService.NOTIFY_UPDATED), eq("Event updated"),
                anyString(), eq(List.of(ORGANISER)), anyMap());
    }

    // --- RSVP ---

    @Test
    @Tag("TC-EVT-04")
    void anyMemberMayAnswer() {
        EventEntity event = event(ORGANISER, TOMORROW);
        when(eventRepository.findById(event.getId())).thenReturn(Optional.of(event));

        service.answer(event.getId(), MEMBER, RsvpResponse.MAYBE);

        verify(store).answer(event.getId(), MEMBER, RsvpResponse.MAYBE, NOW_MICROS);
    }

    // --- FR-EVT-05: reminders ---

    @Test
    void theOrganiserAddsAReminderUnderTheirOwnLimitAndItIsScheduled() {
        when(ruleService.getEffectiveRules("org-1", "IN-KL")).thenReturn(new EffectiveEventRules(true, 20, 5));
        EventEntity event = event(ORGANISER, TOMORROW);
        when(eventRepository.findById(event.getId())).thenReturn(Optional.of(event));
        EventReminderEntity saved = reminder(event.getId(), 60, TOMORROW.minus(60, ChronoUnit.MINUTES), null);
        when(store.addReminder(event.getId(), 60, 5, NOW_MICROS)).thenReturn(saved);

        ReminderDto dto = service.addReminder(USER, event.getId(), 60);

        assertThat(dto).isEqualTo(new ReminderDto(saved.getId(), event.getId(), 60,
                TOMORROW.minus(60, ChronoUnit.MINUTES), null));
        verify(reminderQueue).schedule(saved.getId(), TOMORROW.minus(60, ChronoUnit.MINUTES));
    }

    @Test
    void remindersCanBeTurnedOffByTheRules() {
        when(ruleService.getEffectiveRules("org-1", "IN-KL")).thenReturn(new EffectiveEventRules(true, 20, 0));

        EventException ex = catchThrowableOfType(EventException.class,
                () -> service.addReminder(USER, UUID.randomUUID(), 60));

        assertThat(ex.getReason()).isEqualTo(Reason.FORBIDDEN);
        assertThat(ex.getMessage()).isEqualTo("Reminders are turned off");
        verifyNoInteractions(store, reminderQueue, groupService);
    }

    @Test
    void aPlainMemberMaySeeButNotChangeReminders() {
        EventEntity event = event(ORGANISER, TOMORROW);
        when(eventRepository.findById(event.getId())).thenReturn(Optional.of(event));
        EventReminderEntity reminder = reminder(event.getId(), 30, TOMORROW.minus(30, ChronoUnit.MINUTES), null);
        when(reminderRepository.findByEventIdOrderByRemindAtAscIdAsc(event.getId())).thenReturn(List.of(reminder));
        CurrentUser member = new CurrentUser(MEMBER, "USER", "IN-KL", "org-1");

        assertThat(service.listReminders(event.getId(), MEMBER).items()).extracting(ReminderDto::reminderId)
                .containsExactly(reminder.getId());
        assertThat(catchThrowableOfType(EventException.class,
                () -> service.addReminder(member, event.getId(), 15)).getReason()).isEqualTo(Reason.FORBIDDEN);
        assertThat(catchThrowableOfType(EventException.class,
                () -> service.deleteReminder(event.getId(), reminder.getId(), MEMBER)).getReason())
                .isEqualTo(Reason.FORBIDDEN);
        verifyNoInteractions(store, reminderQueue);
    }

    @Test
    void anOutsiderCannotSeeReminders() {
        EventEntity event = event(ORGANISER, TOMORROW);
        when(eventRepository.findById(event.getId())).thenReturn(Optional.of(event));
        UUID outsider = UUID.randomUUID();
        when(groupService.memberRole(GROUP, outsider)).thenReturn(Optional.empty());

        assertThat(catchThrowableOfType(EventException.class,
                () -> service.listReminders(event.getId(), outsider)).getReason()).isEqualTo(Reason.NOT_FOUND);
    }

    @Test
    void deletingAReminderTakesItOffTheSchedule() {
        EventEntity event = event(ORGANISER, TOMORROW);
        when(eventRepository.findById(event.getId())).thenReturn(Optional.of(event));
        UUID reminderId = UUID.randomUUID();

        service.deleteReminder(event.getId(), reminderId, ORGANISER);

        verify(store).deleteReminder(event.getId(), reminderId, NOW_MICROS);
        verify(reminderQueue).unschedule(List.of(reminderId));
    }

    @Test
    void editingAnEventMovesPendingRemindersOnTheSchedule() {
        EventEntity event = event(ORGANISER, TOMORROW);
        when(eventRepository.findById(event.getId())).thenReturn(Optional.of(event));
        when(store.update(eq(event.getId()), any(), eq(NOW_MICROS))).thenReturn(event);
        EventReminderEntity pending = reminder(event.getId(), 60, TOMORROW.minus(60, ChronoUnit.MINUTES), null);
        EventReminderEntity sent = reminder(event.getId(), 1440, TOMORROW.minus(1, ChronoUnit.DAYS), NOW_MICROS);
        when(reminderRepository.findByEventIdOrderByRemindAtAscIdAsc(event.getId())).thenReturn(List.of(sent, pending));

        service.updateEvent(event.getId(), ORGANISER, request(TOMORROW));

        verify(reminderQueue).schedule(pending.getId(), pending.getRemindAt());
        verify(reminderQueue).unschedule(List.of(sent.getId()));
    }

    @Test
    @Tag("TC-EVT-03")
    void cancellingOrDeletingAnEventTakesItsRemindersOffTheSchedule() {
        EventEntity event = event(ORGANISER, TOMORROW);
        when(eventRepository.findById(event.getId())).thenReturn(Optional.of(event));
        when(store.cancel(event.getId(), NOW_MICROS)).thenReturn(event);
        when(store.delete(event.getId())).thenReturn(event);
        List<UUID> reminderIds = List.of(UUID.randomUUID(), UUID.randomUUID());
        when(reminderRepository.findIdsByEventId(event.getId())).thenReturn(reminderIds);

        service.cancelEvent(event.getId(), ORGANISER);
        service.deleteEvent(event.getId(), ORGANISER);

        verify(reminderQueue, times(2)).unschedule(reminderIds);
    }

    // --- CancelGroupEvents ---

    @Test
    void cancellingAGroupsEventsTakesTheirRemindersOffTheScheduleWithoutTellingAnyone() {
        List<UUID> eventIds = List.of(UUID.randomUUID(), UUID.randomUUID());
        List<UUID> reminderIds = List.of(UUID.randomUUID());
        when(store.cancelGroupEvents(GROUP, NOW_MICROS)).thenReturn(new EventStore.GroupCancellation(eventIds,
                reminderIds));

        assertThat(service.cancelGroupEvents(GROUP)).isEqualTo(2);

        verify(reminderQueue).unschedule(reminderIds);
        verifyNoInteractions(groupService);
    }

    @Test
    void cancellingAGroupWithNothingLeftReturnsZero() {
        when(store.cancelGroupEvents(GROUP, NOW_MICROS)).thenReturn(new EventStore.GroupCancellation(List.of(),
                List.of()));

        assertThat(service.cancelGroupEvents(GROUP)).isZero();
        verifyNoInteractions(groupService);
    }

    // --- Helpers ---

    private static EventReminderEntity reminder(UUID eventId, int offsetMinutes, Instant remindAt, Instant sentAt) {
        EventReminderEntity reminder = new EventReminderEntity(eventId, offsetMinutes, remindAt);
        ReflectionTestUtils.setField(reminder, "id", UUID.randomUUID());
        ReflectionTestUtils.setField(reminder, "sentAt", sentAt);
        return reminder;
    }

    private static EventRequest request(Instant startsAt) {
        return new EventRequest("Picnic", null, null, startsAt, null);
    }

    private static EventEntity event(UUID createdBy, Instant startsAt) {
        EventEntity event = new EventEntity(GROUP, new EventDetails("Picnic", null, null, startsAt, null),
                createdBy, NOW_MICROS);
        ReflectionTestUtils.setField(event, "id", UUID.randomUUID());
        return event;
    }

    private static EventRsvpRepository.RsvpCountRow row(UUID eventId, RsvpResponse response, long total) {
        return new EventRsvpRepository.RsvpCountRow() {
            @Override
            public UUID getEventId() {
                return eventId;
            }

            @Override
            public RsvpResponse getResponse() {
                return response;
            }

            @Override
            public long getTotal() {
                return total;
            }
        };
    }
}
