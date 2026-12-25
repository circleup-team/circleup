package com.circleup.group.blocks;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import java.util.UUID;

/**
 * API representation of a user currently blocked by the authenticated caller.
 */
public record BlockedUserResponse(
        UUID userId,
        String displayName,
        Instant blockedAt,
        @JsonInclude(JsonInclude.Include.NON_NULL) String avatarUrl
) {
}
