package com.circleup.events.events;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Instant;

/**
 * Body of {@code POST /api/v1/groups/{groupId}/events} and {@code PUT /api/v1/events/{eventId}}. An
 * edit replaces every field, so leaving out {@code description} clears it.
 *
 * @param startsAt must be in the future
 * @param endsAt   optional; after {@code startsAt}
 */
public record EventRequest(
        @NotBlank(message = "title is required")
        @Size(max = 200, message = "title must have at most 200 characters")
        String title,

        @Size(max = 2000, message = "description must have at most 2000 characters")
        String description,

        @Size(max = 500, message = "location must have at most 500 characters")
        String location,

        @NotNull(message = "startsAt is required")
        Instant startsAt,

        Instant endsAt
) {
}
