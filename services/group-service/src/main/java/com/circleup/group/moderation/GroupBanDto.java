package com.circleup.group.moderation;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import java.util.UUID;

/**
 * API representation of a banned user in a group (#9).
 */
public record GroupBanDto(
        UUID groupId,
        UUID userId,
        UUID bannedBy,
        String reason,
        Instant createdAt,
        String displayName,
        @JsonInclude(JsonInclude.Include.NON_NULL) String avatarUrl
) {
}
