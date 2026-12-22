package com.circleup.events.reminders;

import java.util.List;
import java.util.UUID;

/**
 * Body of {@code GET /api/v1/events/{eventId}/reminders}: the event's reminders, the earliest first.
 */
public record EventRemindersResponse(UUID eventId, List<ReminderDto> items) {

    public EventRemindersResponse {
        items = List.copyOf(items);
    }
}
