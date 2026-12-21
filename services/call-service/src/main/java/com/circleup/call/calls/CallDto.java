package com.circleup.call.calls;

import java.time.Instant;
import java.util.UUID;

/**
 * A call as returned by the REST API.
 *
 * @param eventId the event the call was started for; null for a call started from the group
 */
public record CallDto(
        UUID callId,
        UUID groupId,
        CallType type,
        CallStatus status,
        UUID startedBy,
        UUID eventId,
        Instant startedAt
) {

    public static CallDto from(CallEntity call) {
        return new CallDto(
                call.getId(),
                call.getGroupId(),
                call.getType(),
                call.getStatus(),
                call.getStartedBy(),
                call.getEventId(),
                call.getStartedAt()
        );
    }
}
