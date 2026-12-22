package com.circleup.events.events;

import jakarta.validation.constraints.NotNull;

/**
 * Body of {@code PUT /api/v1/events/{eventId}/rsvp}.
 */
public record RsvpRequest(
        @NotNull(message = "response is required")
        RsvpResponse response
) {
}
