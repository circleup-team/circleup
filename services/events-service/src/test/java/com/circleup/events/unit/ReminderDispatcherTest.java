package com.circleup.events.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.circleup.events.grpc.client.GroupServiceClient;
import com.circleup.events.grpc.client.GroupServiceException;
import com.circleup.events.reminders.DueReminder;
import com.circleup.events.reminders.EventReminderEntity;
import com.circleup.events.reminders.EventReminderRepository;
import com.circleup.events.reminders.ReminderDispatcher;
import com.circleup.events.reminders.ReminderProperties;
import com.circleup.events.reminders.ReminderQueue;
import com.circleup.events.reminders.ReminderStore;
import io.grpc.Status;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.test.util.ReflectionTestUtils;

class ReminderDispatcherTest {

    private static final Instant NOW = Instant.parse("2026-12-22T17:00:10.123456789Z");
    private static final Instant NOW_MICROS = NOW.truncatedTo(ChronoUnit.MICROS);
    private static final Instant STARTS = Instant.parse("2026-12-22T18:00:00Z");
    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID EVENT = UUID.randomUUID();
    private static final UUID GOING = UUID.randomUUID();
    private static final UUID MAYBE = UUID.randomUUID();
    private static final UUID LEFT_GROUP = UUID.randomUUID();

    private final ReminderQueue queue = mock(ReminderQueue.class);
    private final ReminderStore store = mock(ReminderStore.class);
    private final EventReminderRepository reminders = mock(EventReminderRepository.class);
    private final GroupServiceClient groupService = mock(GroupServiceClient.class);
    private final ReminderProperties properties = new ReminderProperties(true, null, null, 2, Duration.ofMinutes(30));
    private final ReminderDispatcher dispatcher = new ReminderDispatcher(queue, store, reminders, groupService,
            properties, Clock.fixed(NOW, ZoneOffset.UTC));

    @Test
    @Tag("TC-EVT-05")
    void sendsADueReminderToAttendeesStillInTheGroupAndTakesItOffTheSchedule() {
        UUID id = UUID.randomUUID();
        when(queue.due(NOW_MICROS, 0, 2)).thenReturn(List.of(id));
        when(store.claim(id, NOW_MICROS)).thenReturn(claimed(due(id, 60, STARTS.minus(60, ChronoUnit.MINUTES),
                GOING, MAYBE, LEFT_GROUP)));
        when(groupService.memberIds(GROUP)).thenReturn(Set.of(GOING, MAYBE, UUID.randomUUID()));

        assertThat(dispatcher.sendDueReminders()).isEqualTo(1);

        @SuppressWarnings("unchecked")
        ArgumentCaptor<Map<String, String>> data = ArgumentCaptor.forClass(Map.class);
        verify(groupService).notifyUsers(eq(List.of(GOING, MAYBE)), eq(ReminderDispatcher.NOTIFY_REMINDER),
                eq("Event reminder"), eq("Movie night starts in 1 hour"), data.capture());
        assertThat(data.getValue()).containsEntry("eventId", EVENT.toString())
                .containsEntry("groupId", GROUP.toString())
                .containsEntry("startsAt", STARTS.toString())
                .containsEntry("reminderId", id.toString())
                .containsEntry("offsetMinutes", "60");
        verify(queue).unschedule(List.of(id));
    }

    @Test
    void aReminderNobodyIsGoingToIsHandledWithoutAsking() {
        UUID id = UUID.randomUUID();
        when(queue.due(NOW_MICROS, 0, 2)).thenReturn(List.of(id));
        when(store.claim(id, NOW_MICROS)).thenReturn(claimed(due(id, 60, STARTS.minus(60, ChronoUnit.MINUTES))));

        assertThat(dispatcher.sendDueReminders()).isEqualTo(1);

        verifyNoInteractions(groupService);
        verify(queue).unschedule(List.of(id));
    }

    @Test
    @Tag("TC-EVT-05")
    void aFailedSendUndoesTheClaimAndKeepsTheReminderForTheNextRun() {
        UUID id = UUID.randomUUID();
        when(queue.due(NOW_MICROS, 0, 2)).thenReturn(List.of(id));
        when(store.claim(id, NOW_MICROS)).thenReturn(claimed(due(id, 60, STARTS.minus(60, ChronoUnit.MINUTES), GOING)));
        when(groupService.memberIds(GROUP)).thenReturn(Set.of(GOING));
        when(groupService.notifyUsers(any(), anyString(), anyString(), anyString(), anyMap()))
                .thenThrow(new GroupServiceException("NotifyUsers", Status.UNAVAILABLE.asRuntimeException()));

        assertThat(dispatcher.sendDueReminders()).isZero();

        verify(store).release(id, NOW_MICROS);
        verify(queue, never()).unschedule(anyCollection());
    }

    @Test
    void aReminderNotDueAnyMoreIsMovedAndOneThatIsGoneIsDropped() {
        UUID moved = UUID.randomUUID();
        UUID gone = UUID.randomUUID();
        Instant later = STARTS.plus(1, ChronoUnit.DAYS);
        when(store.claim(moved, NOW_MICROS)).thenReturn(new ReminderStore.Claim(null, later));
        when(store.claim(gone, NOW_MICROS)).thenReturn(new ReminderStore.Claim(null, null));
        when(queue.due(NOW_MICROS, 0, 2)).thenReturn(List.of(moved, gone)).thenReturn(List.of());

        assertThat(dispatcher.sendDueReminders()).isZero();

        verify(queue).schedule(moved, later);
        verify(queue).unschedule(List.of(gone));
        verifyNoInteractions(groupService);
    }

    @Test
    @Tag("TC-EVT-05")
    void aReminderTooLateIsDroppedNotSent() {
        UUID late = UUID.randomUUID();
        UUID afterStart = UUID.randomUUID();
        when(queue.due(NOW_MICROS, 0, 2)).thenReturn(List.of(late, afterStart)).thenReturn(List.of());
        // Due 31 minutes ago, for an event that has not started.
        when(store.claim(late, NOW_MICROS)).thenReturn(claimed(new DueReminder(late, EVENT, GROUP, "Late",
                NOW.plus(1, ChronoUnit.HOURS), 91, NOW.minus(31, ChronoUnit.MINUTES), List.of(GOING))));
        // Due 5 minutes ago, "10 minutes before" an event that started 5 minutes ago.
        when(store.claim(afterStart, NOW_MICROS)).thenReturn(claimed(new DueReminder(afterStart, EVENT, GROUP,
                "Started", NOW.minus(5, ChronoUnit.MINUTES), 10, NOW.minus(15, ChronoUnit.MINUTES), List.of(GOING))));

        assertThat(dispatcher.sendDueReminders()).isZero();

        verify(queue).unschedule(List.of(late));
        verify(queue).unschedule(List.of(afterStart));
        verifyNoInteractions(groupService);
    }

    @Test
    void aWhenItStartsReminderAMinuteLateIsStillSent() {
        UUID id = UUID.randomUUID();
        when(queue.due(NOW_MICROS, 0, 2)).thenReturn(List.of(id));
        Instant startedAt = NOW.minus(1, ChronoUnit.MINUTES);
        when(store.claim(id, NOW_MICROS)).thenReturn(claimed(new DueReminder(id, EVENT, GROUP, "Kick-off",
                startedAt, 0, startedAt, List.of(GOING))));
        when(groupService.memberIds(GROUP)).thenReturn(Set.of(GOING));

        assertThat(dispatcher.sendDueReminders()).isEqualTo(1);

        verify(groupService).notifyUsers(eq(List.of(GOING)), anyString(), anyString(), eq("Kick-off is starting now"),
                anyMap());
    }

    @Test
    void readsPageAfterPageSkippingThoseThatStayOnTheSchedule() {
        UUID failing = UUID.randomUUID();
        UUID first = UUID.randomUUID();
        UUID second = UUID.randomUUID();
        when(queue.due(NOW_MICROS, 0, 2)).thenReturn(List.of(failing, first));
        when(queue.due(NOW_MICROS, 1, 2)).thenReturn(List.of(second));
        when(store.claim(failing, NOW_MICROS)).thenThrow(new IllegalStateException("database hiccup"));
        when(store.claim(first, NOW_MICROS)).thenReturn(claimed(due(first, 60, NOW)));
        when(store.claim(second, NOW_MICROS)).thenReturn(claimed(due(second, 60, NOW)));

        assertThat(dispatcher.sendDueReminders()).isEqualTo(2);

        verify(queue).due(NOW_MICROS, 1, 2);
        verify(queue, never()).unschedule(List.of(failing));
    }

    @Test
    void resyncPutsEveryPendingReminderOnTheSchedulePageByPage() {
        EventReminderEntity a = reminder(STARTS.minus(1, ChronoUnit.DAYS));
        EventReminderEntity b = reminder(STARTS.minus(1, ChronoUnit.HOURS));
        EventReminderEntity c = reminder(STARTS);
        when(reminders.findUnsentAfter(Instant.EPOCH, new UUID(0, 0), 2)).thenReturn(List.of(a, b));
        when(reminders.findUnsentAfter(b.getRemindAt(), b.getId(), 2)).thenReturn(List.of(c));

        assertThat(dispatcher.resync()).isEqualTo(3);

        verify(queue).scheduleAll(List.of(a, b));
        verify(queue).scheduleAll(List.of(c));
    }

    @Test
    void anEmptyScheduleDoesNothing() {
        when(queue.due(any(), anyLong(), anyLong())).thenReturn(List.of());

        assertThat(dispatcher.sendDueReminders()).isZero();

        verifyNoInteractions(store, groupService);
    }

    private static ReminderStore.Claim claimed(DueReminder due) {
        return new ReminderStore.Claim(due, null);
    }

    private static DueReminder due(UUID id, int offsetMinutes, Instant remindAt, UUID... attendees) {
        return new DueReminder(id, EVENT, GROUP, "Movie night", STARTS, offsetMinutes, remindAt, List.of(attendees));
    }

    private static EventReminderEntity reminder(Instant remindAt) {
        EventReminderEntity reminder = new EventReminderEntity(EVENT, 0, remindAt);
        ReflectionTestUtils.setField(reminder, "id", UUID.randomUUID());
        return reminder;
    }
}
