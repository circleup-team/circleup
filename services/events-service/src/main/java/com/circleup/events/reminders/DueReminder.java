package com.circleup.events.reminders;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * A reminder that the job has claimed, with what it needs to send it.
 *
 * @param attendeeIds members who answered GOING or MAYBE, as the database has them
 */
public record DueReminder(
        UUID reminderId,
        UUID eventId,
        UUID groupId,
        String title,
        Instant startsAt,
        int offsetMinutes,
        Instant remindAt,
        List<UUID> attendeeIds
) {

    public DueReminder {
        attendeeIds = List.copyOf(attendeeIds);
    }
}
