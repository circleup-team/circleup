package com.circleup.events.events;

import java.time.Instant;

/**
 * What the organiser sets when creating or editing an event, already checked and trimmed.
 *
 * @param description null if none
 * @param location    null if none
 * @param endsAt      null if the event has no set end
 */
public record EventDetails(
        String title,
        String description,
        String location,
        Instant startsAt,
        Instant endsAt
) {
}
