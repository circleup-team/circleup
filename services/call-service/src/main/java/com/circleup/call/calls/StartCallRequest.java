package com.circleup.call.calls;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;

/**
 * Body of {@code POST /api/v1/groups/{groupId}/calls}. Calls for an event are started by Events
 * Service over gRPC, so there is no event ID here.
 *
 * @param memberIds the members to ring; null for every member
 */
public record StartCallRequest(
        @NotNull(message = "type is required")
        CallType type,

        @Size(min = 1, max = MAX_MEMBERS, message = "Choose who to call")
        List<UUID> memberIds
) {

    static final int MAX_MEMBERS = 500;
}
