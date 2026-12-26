package com.circleup.group.group;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import java.util.UUID;

/**
 * API representation of a group member matching the frontend {@code GroupMemberDto} contract.
 *
 * @param avatarUrl address of the member's profile photo; left out of the JSON when there is none
 */
public record GroupMemberResponse(
        UUID groupId,
        UUID userId,
        String displayName,
        GroupRole role,
        Instant joinedAt,
        @JsonInclude(JsonInclude.Include.NON_NULL) String avatarUrl
) {

    public GroupMemberResponse(UUID groupId, UUID userId, String displayName, GroupRole role, Instant joinedAt) {
        this(groupId, userId, displayName, role, joinedAt, null);
    }

    public static final String UNKNOWN_DISPLAY_NAME = "Unknown member";

    public static GroupMemberResponse from(GroupMemberEntity entity) {
        return from(entity, UNKNOWN_DISPLAY_NAME);
    }

    public static GroupMemberResponse from(GroupMemberEntity entity, String displayName) {
        return from(entity, displayName, null);
    }

    public static GroupMemberResponse from(GroupMemberEntity entity, String displayName, String avatarUrl) {
        String resolvedName = (displayName == null || displayName.isBlank())
                ? UNKNOWN_DISPLAY_NAME
                : displayName.trim();
        return new GroupMemberResponse(
                entity.getGroupId(),
                entity.getUserId(),
                resolvedName,
                entity.getRole(),
                entity.getJoinedAt(),
                avatarUrl
        );
    }
}
