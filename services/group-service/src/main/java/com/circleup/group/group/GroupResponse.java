package com.circleup.group.group;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;

/**
 * API representation of a group and its current member count.
 */
public record GroupResponse(
        UUID id,
        String name,
        UUID ownerId,
        String description,
        Map<String, Object> metadata,
        long memberCount,
        Instant createdAt,
        Instant updatedAt,
        @JsonInclude(JsonInclude.Include.NON_NULL) String avatarUrl
) {

    public GroupResponse(
            UUID id,
            String name,
            UUID ownerId,
            String description,
            Map<String, Object> metadata,
            long memberCount,
            Instant createdAt,
            Instant updatedAt
    ) {
        this(id, name, ownerId, description, metadata, memberCount, createdAt, updatedAt, null);
    }

    public static GroupResponse from(GroupEntity entity, long memberCount) {
        return new GroupResponse(
                entity.getId(),
                entity.getName(),
                entity.getOwnerId(),
                entity.getDescription(),
                entity.getMetadata() == null ? Map.of() : Map.copyOf(entity.getMetadata()),
                memberCount,
                entity.getCreatedAt(),
                entity.getUpdatedAt(),
                entity.getAvatarUrl()
        );
    }
}
