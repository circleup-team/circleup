package com.circleup.events.reminders;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;

/**
 * Body of {@code POST /api/v1/events/{eventId}/reminders}.
 *
 * @param offsetMinutes how long before the start the reminder goes out: 0 is "when it starts", at
 *                      most 30 days (43200)
 */
public record ReminderRequest(
        @NotNull(message = "offsetMinutes is required")
        @Min(value = 0, message = "offsetMinutes must be between 0 and " + ReminderRequest.MAX_OFFSET_MINUTES)
        @Max(value = ReminderRequest.MAX_OFFSET_MINUTES,
                message = "offsetMinutes must be between 0 and " + ReminderRequest.MAX_OFFSET_MINUTES)
        Integer offsetMinutes
) {

    /** 30 days, as chk_event_reminders_offset allows. */
    public static final int MAX_OFFSET_MINUTES = 43200;
}
