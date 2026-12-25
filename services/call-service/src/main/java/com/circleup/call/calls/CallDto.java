package com.circleup.call.calls;

import java.time.Instant;
import java.util.UUID;

/**
 * A call as returned by the REST API.
 *
 * @param groupId        null for a 1:1 {@code DIRECT} call
 * @param targetUserId   callee user ID for a {@code DIRECT} call; null for {@code GROUP} calls
 * @param conversationId direct conversation ID when started from a DM; null otherwise
 * @param eventId        the event the call was started for; null for a group/direct call
 * @param endedAt        null while the call is ringing or active
 * @param endReason      why the call ended; null while it is ringing or active
 */
public record CallDto(
        UUID callId,
        UUID groupId,
        CallType type,
        CallStatus status,
        UUID startedBy,
        UUID eventId,
        Instant startedAt,
        Instant endedAt,
        CallEndReason endReason,
        CallScope callScope,
        UUID targetUserId,
        UUID conversationId
) {

    public CallDto(
            UUID callId,
            UUID groupId,
            CallType type,
            CallStatus status,
            UUID startedBy,
            UUID eventId,
            Instant startedAt,
            Instant endedAt,
            CallEndReason endReason
    ) {
        this(callId, groupId, type, status, startedBy, eventId, startedAt, endedAt, endReason,
                CallScope.GROUP, null, null);
    }

    public static CallDto from(CallEntity call) {
        return new CallDto(
                call.getId(),
                call.getGroupId(),
                call.getType(),
                call.getStatus(),
                call.getStartedBy(),
                call.getEventId(),
                call.getStartedAt(),
                call.getEndedAt(),
                call.getEndReason(),
                call.getCallScope(),
                call.getTargetUserId(),
                call.getConversationId()
        );
    }
}
