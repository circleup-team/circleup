package com.circleup.call.calls;

import jakarta.validation.constraints.NotNull;
import java.util.UUID;

/** Body of {@code POST /api/v1/calls/direct}. */
public record StartDirectCallRequest(
        @NotNull(message = "targetUserId is required") UUID targetUserId,
        @NotNull(message = "type must be AUDIO or VIDEO") CallType type,
        UUID conversationId
) {
}
