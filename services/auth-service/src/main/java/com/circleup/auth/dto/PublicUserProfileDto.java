package com.circleup.auth.dto;

import com.circleup.auth.entity.UserEntity;
import com.circleup.auth.entity.UserStatus;
import java.time.Instant;
import java.util.UUID;

/**
 * Minimal public profile returned by {@code GET /api/v1/users/{userId}} and
 * {@code GET /api/v1/users/search}. Excludes private contact details, date of birth,
 * password hashes, and tokens.
 */
public record PublicUserProfileDto(
        UUID id,
        String name,
        String avatarUrl,
        String region,
        String orgId,
        UserStatus status,
        Instant createdAt
) {

    public static PublicUserProfileDto from(UserEntity entity) {
        return new PublicUserProfileDto(
                entity.getId(),
                entity.getName(),
                entity.getAvatarUrl(),
                entity.getRegion(),
                entity.getOrgId(),
                entity.getStatus(),
                entity.getCreatedAt()
        );
    }
}
