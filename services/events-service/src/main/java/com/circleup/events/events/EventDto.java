package com.circleup.events.events;

import java.time.Instant;
import java.util.UUID;

/**
 * An event as returned by the REST API, as seen by one member.
 *
 * @param endsAt      null if the event has no set end
 * @param latitude    the point chosen on the map, with {@code longitude}; both null if none
 * @param cancelledAt null unless the event is cancelled
 * @param rsvpCounts  how many members answered what (FR-EVT-07)
 * @param myRsvp      the viewer's own answer; null if they have not answered
 */
public record EventDto(
        UUID eventId,
        UUID groupId,
        String title,
        String description,
        String location,
        Instant startsAt,
        Instant endsAt,
        EventStatus status,
        UUID createdBy,
        Instant createdAt,
        Instant updatedAt,
        Instant cancelledAt,
        RsvpCounts rsvpCounts,
        RsvpResponse myRsvp,
        Double latitude,
        Double longitude
) {

    public EventDto(UUID eventId, UUID groupId, String title, String description, String location, Instant startsAt,
                    Instant endsAt, EventStatus status, UUID createdBy, Instant createdAt, Instant updatedAt,
                    Instant cancelledAt, RsvpCounts rsvpCounts, RsvpResponse myRsvp) {
        this(eventId, groupId, title, description, location, startsAt, endsAt, status, createdBy, createdAt,
                updatedAt, cancelledAt, rsvpCounts, myRsvp, null, null);
    }

    public static EventDto from(EventEntity event, RsvpCounts counts, RsvpResponse myRsvp) {
        return new EventDto(
                event.getId(),
                event.getGroupId(),
                event.getTitle(),
                event.getDescription(),
                event.getLocation(),
                event.getStartsAt(),
                event.getEndsAt(),
                event.getStatus(),
                event.getCreatedBy(),
                event.getCreatedAt(),
                event.getUpdatedAt(),
                event.getCancelledAt(),
                counts,
                myRsvp,
                event.getLatitude(),
                event.getLongitude()
        );
    }
}
