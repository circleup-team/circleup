package com.circleup.call.calls;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * A ringing or active call as admins see it in the portal: the call, where it was started from
 * (the caller's region and organisation), and who is in it now.
 *
 * @param orgId          the caller's organisation; null if they have none
 * @param participantIds the users in the call now, ordered by ID; empty while nobody has joined
 */
public record AdminCallDto(
        UUID callId,
        UUID groupId,
        CallType type,
        CallStatus status,
        UUID startedBy,
        UUID eventId,
        String region,
        String orgId,
        Instant startedAt,
        List<UUID> participantIds,
        CallScope callScope,
        UUID targetUserId
) {

    public AdminCallDto(
            UUID callId,
            UUID groupId,
            CallType type,
            CallStatus status,
            UUID startedBy,
            UUID eventId,
            String region,
            String orgId,
            Instant startedAt,
            List<UUID> participantIds
    ) {
        this(callId, groupId, type, status, startedBy, eventId, region, orgId, startedAt,
                participantIds, CallScope.GROUP, null);
    }

    public AdminCallDto {
        participantIds = participantIds == null ? List.of() : List.copyOf(participantIds);
    }

    public static AdminCallDto of(CallEntity call, List<UUID> participantIds) {
        return new AdminCallDto(call.getId(), call.getGroupId(), call.getType(), call.getStatus(),
                call.getStartedBy(), call.getEventId(), call.getRegion(), call.getOrgId(), call.getStartedAt(),
                participantIds, call.getCallScope(), call.getTargetUserId());
    }
}
