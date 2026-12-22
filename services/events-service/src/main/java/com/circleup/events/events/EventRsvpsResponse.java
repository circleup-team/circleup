package com.circleup.events.events;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * Who answered an event and how (FR-EVT-07), earliest answer first.
 */
public record EventRsvpsResponse(UUID eventId, RsvpCounts counts, List<Rsvp> items) {

    public record Rsvp(UUID userId, RsvpResponse response, Instant respondedAt) {

        public static Rsvp from(EventRsvpEntity rsvp) {
            return new Rsvp(rsvp.getUserId(), rsvp.getResponse(), rsvp.getRespondedAt());
        }
    }
}
