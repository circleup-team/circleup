package com.circleup.group.moderation;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import java.util.UUID;

/**
 * API representation of a pending join approval request (#4).
 */
public record GroupJoinRequestDto(
        UUID id,
        UUID groupId,
        UUID userId,
        UUID inviteId,
        GroupJoinRequestStatus status,
        Instant createdAt,
        String displayName,
        @JsonInclude(JsonInclude.Include.NON_NULL) String avatarUrl
) {
}
