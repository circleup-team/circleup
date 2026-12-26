package com.circleup.call.calls;

import com.fasterxml.jackson.annotation.JsonIgnore;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * A group's ringing or active call, with who is in it now, so the group screen can show
 * "3 people are in the call". The fields of {@link CallDto} plus {@code participantIds}.
 *
 * @param participantIds the users in the call now, ordered by ID; empty while nobody has joined
 */
public record ActiveCallDto(
        UUID callId,
        UUID groupId,
        CallType type,
        CallStatus status,
        UUID startedBy,
        UUID eventId,
        Instant startedAt,
        Instant endedAt,
        CallEndReason endReason,
        List<UUID> participantIds,
        CallScope callScope,
        UUID targetUserId,
        UUID conversationId
) {

    public ActiveCallDto {
        participantIds = participantIds == null ? List.of() : List.copyOf(participantIds);
    }

    public ActiveCallDto(
            UUID callId,
            UUID groupId,
            CallType type,
            CallStatus status,
            UUID startedBy,
            UUID eventId,
            Instant startedAt,
            Instant endedAt,
            CallEndReason endReason,
            List<UUID> participantIds
    ) {
        this(callId, groupId, type, status, startedBy, eventId, startedAt, endedAt, endReason, participantIds,
                CallScope.GROUP, null, null);
    }

    public static ActiveCallDto of(CallDto call, List<UUID> participantIds) {
        return new ActiveCallDto(call.callId(), call.groupId(), call.type(), call.status(), call.startedBy(),
                call.eventId(), call.startedAt(), call.endedAt(), call.endReason(), participantIds,
                call.callScope(), call.targetUserId(), call.conversationId());
    }

    /** The call without its participants. */
    @JsonIgnore
    public CallDto call() {
        return new CallDto(callId, groupId, type, status, startedBy, eventId, startedAt, endedAt, endReason,
                callScope, targetUserId, conversationId);
    }
}
