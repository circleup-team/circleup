package com.circleup.group.group;

import java.time.Instant;
import java.util.UUID;

/**
 * API representation of a group member matching the frontend {@code GroupMemberDto} contract.
 */
public record GroupMemberResponse(
        UUID groupId,
        UUID userId,
        String displayName,
        GroupRole role,
        Instant joinedAt
) {

    public static final String UNKNOWN_DISPLAY_NAME = "Unknown member";

    public static GroupMemberResponse from(GroupMemberEntity entity) {
        return from(entity, UNKNOWN_DISPLAY_NAME);
    }

    public static GroupMemberResponse from(GroupMemberEntity entity, String displayName) {
        String resolvedName = (displayName == null || displayName.isBlank())
                ? UNKNOWN_DISPLAY_NAME
                : displayName.trim();
        return new GroupMemberResponse(
                entity.getGroupId(),
                entity.getUserId(),
                resolvedName,
                entity.getRole(),
                entity.getJoinedAt()
        );
    }
}
