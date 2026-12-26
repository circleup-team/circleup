package com.circleup.call.calls;

import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;

/**
 * Body of {@code POST /api/v1/calls/{callId}/ring}.
 *
 * @param userIds whom to ring; null for everyone who is not in the call
 */
public record RingRequest(
        @Size(min = 1, max = StartCallRequest.MAX_MEMBERS, message = "Choose who to ring")
        List<UUID> userIds
) {
}
