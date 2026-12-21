package com.circleup.auth.dto;

import com.circleup.auth.entity.UserEntity;
import com.circleup.auth.entity.UserRole;
import com.circleup.auth.entity.UserStatus;
import java.time.Instant;
import java.util.UUID;

/**
 * Non-secret authenticated user profile returned in auth responses.
 * Never includes {@code passwordHash} or refresh token hashes.
 */
public record UserSummaryDto(
        UUID id,
        String name,
        String email,
        String phone,
        String region,
        String orgId,
        UserRole role,
        UserStatus status,
        String avatarUrl,
        Instant createdAt
) {

    public static UserSummaryDto from(UserEntity entity) {
        return new UserSummaryDto(
                entity.getId(),
                entity.getName(),
                entity.getEmail(),
                entity.getPhone(),
                entity.getRegion(),
                entity.getOrgId(),
                entity.getRole(),
                entity.getStatus(),
                entity.getAvatarUrl(),
                entity.getCreatedAt()
        );
    }
}

