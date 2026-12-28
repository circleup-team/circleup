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
        @JsonInclude(JsonInclude.Include.NON_NULL) String avatarUrl,
        @JsonInclude(JsonInclude.Include.NON_NULL) Boolean chatMuted,
        @JsonInclude(JsonInclude.Include.NON_NULL) Instant chatMutedUntil
) {

    public GroupMemberResponse(UUID groupId, UUID userId, String displayName, GroupRole role, Instant joinedAt) {
        this(groupId, userId, displayName, role, joinedAt, null, null, null);
    }

    public GroupMemberResponse(
            UUID groupId,
            UUID userId,
            String displayName,
            GroupRole role,
            Instant joinedAt,
            String avatarUrl
    ) {
        this(groupId, userId, displayName, role, joinedAt, avatarUrl, null, null);
    }

    public static final String UNKNOWN_DISPLAY_NAME = "Unknown member";

    public static GroupMemberResponse from(GroupMemberEntity entity) {
        return from(entity, UNKNOWN_DISPLAY_NAME);
    }

    public static GroupMemberResponse from(GroupMemberEntity entity, String displayName) {
        return from(entity, displayName, null);
    }

    public static GroupMemberResponse from(GroupMemberEntity entity, String displayName, String avatarUrl) {
        return from(entity, displayName, avatarUrl, Instant.now());
    }

    public static GroupMemberResponse from(
            GroupMemberEntity entity,
            String displayName,
            String avatarUrl,
            Instant now
    ) {
        String resolvedName = (displayName == null || displayName.isBlank())
                ? UNKNOWN_DISPLAY_NAME
                : displayName.trim();
        boolean muted = entity.isChatMutedAt(now);
        Instant mutedUntil = entity.isChatMutedForever() ? null : (muted ? entity.getChatMutedUntil() : null);
        return new GroupMemberResponse(
                entity.getGroupId(),
                entity.getUserId(),
                resolvedName,
                entity.getRole(),
                entity.getJoinedAt(),
                avatarUrl,
                muted ? Boolean.TRUE : null,
                mutedUntil
        );
    }
}
