package com.circleup.events.events;

import java.time.Instant;

/**
 * What the organiser sets when creating or editing an event, already checked and trimmed.
 *
 * @param description null if none
 * @param location    null if none
 * @param endsAt      null if the event has no set end
 * @param latitude    null if no point on the map was chosen, as is {@code longitude}
 */
public record EventDetails(
        String title,
        String description,
        String location,
        Instant startsAt,
        Instant endsAt,
        Double latitude,
        Double longitude
) {

    public EventDetails(String title, String description, String location, Instant startsAt, Instant endsAt) {
        this(title, description, location, startsAt, endsAt, null, null);
    }
}
