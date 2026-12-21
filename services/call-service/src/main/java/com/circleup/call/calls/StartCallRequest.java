package com.circleup.call.calls;

import jakarta.validation.constraints.NotNull;

/**
 * Body of {@code POST /api/v1/groups/{groupId}/calls}. Calls for an event are started by Events
 * Service over gRPC, so there is no event ID here.
 */
public record StartCallRequest(
        @NotNull(message = "type is required")
        CallType type
) {
}
