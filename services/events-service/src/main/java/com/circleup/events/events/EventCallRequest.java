package com.circleup.events.events;

import jakarta.validation.constraints.NotNull;

/**
 * Body of {@code POST /api/v1/events/{eventId}/call}.
 *
 * @param mode     {@code CALL} or {@code NOTIFY}
 * @param callType {@code AUDIO} or {@code VIDEO}, for {@code CALL} only; {@code AUDIO} if left out
 */
public record EventCallRequest(
        @NotNull(message = "mode is required")
        EventCallMode mode,

        CallType callType
) {

    public enum CallType {
        AUDIO, VIDEO
    }
}
