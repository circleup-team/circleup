package com.circleup.events.reminders;

import java.time.Instant;
import java.util.UUID;

/**
 * A reminder of an event, as the API shows it.
 *
 * @param remindAt when it goes out; follows the event's start time
 * @param sentAt   when it went out; null while pending
 */
public record ReminderDto(
        UUID reminderId,
        UUID eventId,
        int offsetMinutes,
        Instant remindAt,
        Instant sentAt
) {

    public static ReminderDto from(EventReminderEntity reminder) {
        return new ReminderDto(reminder.getId(), reminder.getEventId(), reminder.getOffsetMinutes(),
                reminder.getRemindAt(), reminder.getSentAt());
    }
}
