package com.circleup.group.invites;

import java.time.Instant;
import java.util.UUID;

/**
 * Authenticated view of a group invite returned to creators/admins and invitees.
 */
public record InviteResponse(
        UUID id,
        UUID groupId,
        String groupName,
        UUID invitedBy,
        UUID inviteeUserId,
        String inviteeContact,
        InviteChannel channel,
        String token,
        InviteStatus status,
        Instant expiresAt,
        Instant createdAt
) {

    public static InviteResponse from(InviteEntity entity, String groupName, Instant now) {
        return new InviteResponse(
                entity.getId(),
                entity.getGroupId(),
                groupName,
                entity.getInvitedBy(),
                entity.getInviteeUserId(),
                entity.getInviteeContact(),
                InviteChannel.fromContact(entity.getInviteeContact()),
                entity.getToken(),
                entity.effectiveStatus(now),
                entity.getExpiresAt(),
                entity.getCreatedAt()
        );
    }
}
