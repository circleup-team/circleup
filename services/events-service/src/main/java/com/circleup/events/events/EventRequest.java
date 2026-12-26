package com.circleup.events.events;

import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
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
 * @param latitude optional point on the map, together with {@code longitude}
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

        Instant endsAt,

        @DecimalMin(value = "-90", message = "latitude must be between -90 and 90")
        @DecimalMax(value = "90", message = "latitude must be between -90 and 90")
        Double latitude,

        @DecimalMin(value = "-180", message = "longitude must be between -180 and 180")
        @DecimalMax(value = "180", message = "longitude must be between -180 and 180")
        Double longitude
) {

    public EventRequest(String title, String description, String location, Instant startsAt, Instant endsAt) {
        this(title, description, location, startsAt, endsAt, null, null);
    }
}
