package com.circleup.group.group;

import java.time.Instant;
import java.util.UUID;

/**
 * API representation of a group member matching the frontend {@code GroupMemberDto} contract.
 */
public record GroupMemberResponse(
        UUID groupId,
        UUID userId,
        GroupRole role,
        Instant joinedAt
) {

    public static GroupMemberResponse from(GroupMemberEntity entity) {
        return new GroupMemberResponse(
                entity.getGroupId(),
                entity.getUserId(),
                entity.getRole(),
                entity.getJoinedAt()
        );
    }
}
