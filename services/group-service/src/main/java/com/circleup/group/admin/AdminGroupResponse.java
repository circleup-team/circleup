package com.circleup.group.admin;

import com.circleup.group.group.GroupEntity;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;

/**
 * Admin view of a group including membership count, open moderation report count, and freeze state
 * (FR-GRP-12).
 */
public record AdminGroupResponse(
        UUID id,
        String name,
        UUID ownerId,
        String description,
        Map<String, Object> metadata,
        long memberCount,
        long openReportCount,
        boolean frozen,
        Instant frozenAt,
        String frozenReason,
        Instant createdAt,
        Instant updatedAt
) {

    public static AdminGroupResponse from(GroupEntity entity, long memberCount, long openReportCount) {
        return new AdminGroupResponse(
                entity.getId(),
                entity.getName(),
                entity.getOwnerId(),
                entity.getDescription(),
                entity.getMetadata() == null ? Map.of() : Map.copyOf(entity.getMetadata()),
                memberCount,
                openReportCount,
                entity.isFrozen(),
                entity.getFrozenAt(),
                entity.getFrozenReason(),
                entity.getCreatedAt(),
                entity.getUpdatedAt()
        );
    }
}
