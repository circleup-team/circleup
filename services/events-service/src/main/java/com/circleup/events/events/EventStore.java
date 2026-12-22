package com.circleup.events.events;

import com.circleup.events.exception.EventException;
import com.circleup.events.exception.EventException.Reason;
import com.circleup.events.reminders.EventReminderEntity;
import com.circleup.events.reminders.EventReminderRepository;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * The database side of events, one transaction per method. Each method checks the event's state
 * again under a row lock, so that it cannot act on an event that changed since the caller read it.
 * {@link EventService} checks who may do what before calling in, so that no transaction waits on
 * Group Service.
 */
@Component
public class EventStore {

    static final String MSG_NOT_FOUND = "Event not found";
    static final String MSG_CANCELLED = "This event is cancelled";
    static final String MSG_ALREADY_CANCELLED = "This event is already cancelled";
    static final String MSG_STARTED = "This event has already started";
    static final String MSG_OVER = "This event is already over";
    static final String MSG_REMINDER_NOT_FOUND = "Reminder not found";
    static final String MSG_REMINDER_EXISTS = "This event already has a reminder at that time";
    static final String MSG_REMINDER_PASSED = "That reminder time has already passed";

    /** First key of the advisory locks taken here, so they cannot clash with another use of them. */
    private static final int GROUP_LOCK_NAMESPACE = 0x45565453; // "EVTS"

    private final EventRepository eventRepository;
    private final EventRsvpRepository rsvpRepository;
    private final EventReminderRepository reminderRepository;
    private final JdbcTemplate jdbc;

    public EventStore(
            EventRepository eventRepository,
            EventRsvpRepository rsvpRepository,
            EventReminderRepository reminderRepository,
            JdbcTemplate jdbc
    ) {
        this.eventRepository = eventRepository;
        this.rsvpRepository = rsvpRepository;
        this.reminderRepository = reminderRepository;
        this.jdbc = jdbc;
    }

    /**
     * Saves a new event, with the organiser answering GOING. Creations in one group take turns, so
     * two at once cannot both slip under the limit.
     *
     * @param maxUpcoming R-EVT-2 for the organiser
     * @throws EventException CONFLICT if the group already has {@code maxUpcoming} upcoming events
     */
    @Transactional
    public EventEntity create(UUID groupId, EventDetails details, UUID createdBy, int maxUpcoming, Instant now) {
        lockGroup(groupId);
        if (eventRepository.countUpcoming(groupId, now) >= maxUpcoming) {
            throw new EventException(Reason.CONFLICT, maxUpcoming == 1
                    ? "This group already has an upcoming event, the most allowed"
                    : "This group already has " + maxUpcoming + " upcoming events, the most allowed");
        }
        EventEntity event = eventRepository.saveAndFlush(new EventEntity(groupId, details, createdBy, now));
        rsvpRepository.upsert(event.getId(), createdBy, RsvpResponse.GOING.name(), now);
        return event;
    }

    /**
     * Replaces the details of an event that is scheduled and has not started, and moves its
     * reminders if the start time changed.
     *
     * @throws EventException NOT_FOUND, or CONFLICT if it is cancelled or has started
     */
    @Transactional
    public EventEntity update(UUID eventId, EventDetails details, Instant now) {
        EventEntity event = eventRepository.findByIdForUpdate(eventId)
                .orElseThrow(() -> new EventException(Reason.NOT_FOUND, MSG_NOT_FOUND));
        requireScheduledAndNotStarted(event, now);
        boolean moved = !event.getStartsAt().equals(details.startsAt());
        event.apply(details, now);
        if (moved) {
            eventRepository.rescheduleReminders(eventId, now);
        }
        return event;
    }

    /**
     * Cancels an event that has not ended and drops its pending reminders. Answers are kept.
     *
     * @throws EventException NOT_FOUND, or CONFLICT if it is already cancelled or over
     */
    @Transactional
    public EventEntity cancel(UUID eventId, Instant now) {
        EventEntity event = eventRepository.findByIdForUpdate(eventId)
                .orElseThrow(() -> new EventException(Reason.NOT_FOUND, MSG_NOT_FOUND));
        if (event.isCancelled()) {
            throw new EventException(Reason.CONFLICT, MSG_ALREADY_CANCELLED);
        }
        if (!event.isScheduledAndNotOver(now)) {
            throw new EventException(Reason.CONFLICT, MSG_OVER);
        }
        event.cancel(now);
        eventRepository.deleteUnsentReminders(eventId);
        return event;
    }

    /**
     * The events a group lost and the reminders they no longer have.
     *
     * @param reminderIds the reminders that had not gone out, now deleted
     */
    public record GroupCancellation(List<UUID> eventIds, List<UUID> reminderIds) {

        static final GroupCancellation NONE = new GroupCancellation(List.of(), List.of());
    }

    /**
     * Cancels every event of the group that is scheduled and has not ended, and drops their pending
     * reminders. Answers are kept. Takes the group's turn as {@link #create} does, so that an event
     * created meanwhile is either cancelled too or not created.
     *
     * @return what was cancelled; nothing if the group had no such event (a repeat call)
     */
    @Transactional
    public GroupCancellation cancelGroupEvents(UUID groupId, Instant now) {
        lockGroup(groupId);
        List<EventEntity> events = eventRepository.findNotOverForUpdate(groupId, now);
        if (events.isEmpty()) {
            return GroupCancellation.NONE;
        }
        List<UUID> eventIds = events.stream().map(EventEntity::getId).toList();
        List<UUID> reminderIds = eventRepository.findUnsentReminderIds(eventIds).stream().map(UUID::fromString)
                .toList();
        for (EventEntity event : events) {
            event.cancel(now);
        }
        eventRepository.flush();
        eventRepository.deleteUnsentRemindersOfEvents(eventIds);
        return new GroupCancellation(eventIds, reminderIds);
    }

    /**
     * Deletes the event with its answers and reminders.
     *
     * @return the event as it was, so the caller can tell members of one that was still on
     * @throws EventException NOT_FOUND
     */
    @Transactional
    public EventEntity delete(UUID eventId) {
        EventEntity event = eventRepository.findByIdForUpdate(eventId)
                .orElseThrow(() -> new EventException(Reason.NOT_FOUND, MSG_NOT_FOUND));
        eventRepository.delete(event);
        return event;
    }

    /**
     * Records a member's answer to an event that is scheduled and has not started.
     *
     * @throws EventException NOT_FOUND, or CONFLICT if it is cancelled or has started
     */
    @Transactional
    public void answer(UUID eventId, UUID userId, RsvpResponse response, Instant now) {
        EventEntity event = eventRepository.findByIdForShare(eventId)
                .orElseThrow(() -> new EventException(Reason.NOT_FOUND, MSG_NOT_FOUND));
        requireScheduledAndNotStarted(event, now);
        rsvpRepository.upsert(eventId, userId, response.name(), now);
    }

    /**
     * Takes back a member's answer to an event that is scheduled and has not started. Nothing
     * happens if they had not answered.
     *
     * @throws EventException NOT_FOUND, or CONFLICT if it is cancelled or has started
     */
    @Transactional
    public void withdrawAnswer(UUID eventId, UUID userId, Instant now) {
        EventEntity event = eventRepository.findByIdForShare(eventId)
                .orElseThrow(() -> new EventException(Reason.NOT_FOUND, MSG_NOT_FOUND));
        requireScheduledAndNotStarted(event, now);
        rsvpRepository.deleteAnswer(eventId, userId);
    }

    /**
     * Adds a reminder {@code offsetMinutes} before the start of an event that is scheduled and has
     * not started. The event's row lock makes two additions at once take turns, so they cannot both
     * slip under the limit.
     *
     * @param maxReminders R-EVT-3 for the user adding it
     * @throws IllegalArgumentException if that time has already passed
     * @throws EventException NOT_FOUND, or CONFLICT if the event is cancelled or has started, already
     *                        has a reminder at that offset or has {@code maxReminders} reminders
     */
    @Transactional
    public EventReminderEntity addReminder(UUID eventId, int offsetMinutes, int maxReminders, Instant now) {
        EventEntity event = eventRepository.findByIdForUpdate(eventId)
                .orElseThrow(() -> new EventException(Reason.NOT_FOUND, MSG_NOT_FOUND));
        requireScheduledAndNotStarted(event, now);
        Instant remindAt = event.getStartsAt().minus(offsetMinutes, ChronoUnit.MINUTES);
        if (!remindAt.isAfter(now)) {
            throw new IllegalArgumentException(MSG_REMINDER_PASSED);
        }
        if (reminderRepository.existsByEventIdAndOffsetMinutes(eventId, offsetMinutes)) {
            throw new EventException(Reason.CONFLICT, MSG_REMINDER_EXISTS);
        }
        if (reminderRepository.countByEventId(eventId) >= maxReminders) {
            throw new EventException(Reason.CONFLICT, maxReminders == 1
                    ? "This event already has a reminder, the most allowed"
                    : "This event already has " + maxReminders + " reminders, the most allowed");
        }
        return reminderRepository.saveAndFlush(new EventReminderEntity(eventId, offsetMinutes, remindAt));
    }

    /**
     * Deletes a reminder of an event that is scheduled and has not started.
     *
     * @throws EventException NOT_FOUND if there is no such event or reminder, or CONFLICT if the event
     *                        is cancelled or has started
     */
    @Transactional
    public void deleteReminder(UUID eventId, UUID reminderId, Instant now) {
        EventEntity event = eventRepository.findByIdForUpdate(eventId)
                .orElseThrow(() -> new EventException(Reason.NOT_FOUND, MSG_NOT_FOUND));
        requireScheduledAndNotStarted(event, now);
        if (reminderRepository.deleteByIdAndEventId(reminderId, eventId) == 0) {
            throw new EventException(Reason.NOT_FOUND, MSG_REMINDER_NOT_FOUND);
        }
    }

    private static void requireScheduledAndNotStarted(EventEntity event, Instant now) {
        if (event.isCancelled()) {
            throw new EventException(Reason.CONFLICT, MSG_CANCELLED);
        }
        if (event.hasStarted(now)) {
            throw new EventException(Reason.CONFLICT, MSG_STARTED);
        }
    }

    /** Held until the transaction ends. Two groups may share a lock key; they then only wait on each other. */
    private void lockGroup(UUID groupId) {
        int key = Long.hashCode(groupId.getMostSignificantBits() ^ groupId.getLeastSignificantBits());
        jdbc.query("SELECT pg_advisory_xact_lock(?, ?)", rs -> { }, GROUP_LOCK_NAMESPACE, key);
    }
}
