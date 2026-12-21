package com.circleup.call.calls;

import java.time.Instant;
import java.util.UUID;

/**
 * Someone in a call, with their microphone and camera state (FR-CALL-07).
 */
public record ParticipantDto(
        UUID userId,
        Instant joinedAt,
        boolean muted,
        boolean videoOn
) {

    public static ParticipantDto from(CallParticipantEntity participant) {
        return new ParticipantDto(
                participant.getUserId(),
                participant.getJoinedAt(),
                participant.isMuted(),
                participant.isVideoOn()
        );
    }
}
