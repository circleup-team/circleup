package com.circleup.events.reminders;

import com.circleup.events.events.EventEntity;
import com.circleup.events.events.EventRepository;
import com.circleup.events.events.EventRsvpRepository;
import java.time.Instant;
import java.util.UUID;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * The database side of the reminder job, one transaction per method.
 */
@Component
public class ReminderStore {

    /**
     * What {@link #claim} found.
     *
     * @param due       the reminder, now marked sent, if this caller claimed it
     * @param notBefore set if the reminder is not due yet because its event moved: when it is
     */
    public record Claim(DueReminder due, Instant notBefore) {

        static final Claim NONE = new Claim(null, null);

        public boolean claimed() {
            return due != null;
        }
    }

    private final EventReminderRepository reminders;
    private final EventRepository events;
    private final EventRsvpRepository rsvps;

    public ReminderStore(EventReminderRepository reminders, EventRepository events, EventRsvpRepository rsvps) {
        this.reminders = reminders;
        this.events = events;
        this.rsvps = rsvps;
    }

    /**
     * Marks the reminder sent if it is due, its event is still on and nobody has claimed it yet.
     * Its event is locked for share first, the way an RSVP locks it: an edit or cancel of the event
     * waits for the claim, and the claim sees the reminder as the last edit left it.
     *
     * @return the claimed reminder; else {@link Claim#notBefore} if it is due later, or nothing if
     *         it is gone, already sent or its event cancelled
     */
    @Transactional
    public Claim claim(UUID reminderId, Instant now) {
        UUID eventId = reminders.lockEventOf(reminderId).orElse(null);
        if (eventId == null) {
            return Claim.NONE;
        }
        EventEntity event = events.findById(eventId).orElse(null);
        EventReminderEntity reminder = reminders.findById(reminderId).orElse(null);
        if (event == null || reminder == null || event.isCancelled() || reminder.isSent()) {
            return Claim.NONE;
        }
        if (reminder.getRemindAt().isAfter(now)) {
            return new Claim(null, reminder.getRemindAt());
        }
        if (reminders.markSent(reminderId, now) == 0) {
            return Claim.NONE; // another instance won
        }
        return new Claim(new DueReminder(reminderId, eventId, event.getGroupId(), event.getTitle(),
                event.getStartsAt(), reminder.getOffsetMinutes(), reminder.getRemindAt(),
                rsvps.findAttendeeIds(eventId)), null);
    }

    /** Undoes a claim whose notification could not be sent, so the next run tries again. */
    @Transactional
    public boolean release(UUID reminderId, Instant claimedAt) {
        return reminders.release(reminderId, claimedAt) == 1;
    }
}
