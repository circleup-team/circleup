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

    /** For the inviter: whether an address or number belongs to an account is not theirs to learn. */
    InviteResponse withoutPendingInvitee() {
        return inviteeContact == null || status != InviteStatus.PENDING ? this
                : new InviteResponse(id, groupId, groupName, invitedBy, null, inviteeContact, channel, token,
                        status, expiresAt, createdAt);
    }

    /** What a user answered to a link, which itself stays open for the others. */
    InviteResponse answeredBy(UUID userId, InviteStatus answer) {
        return new InviteResponse(id, groupId, groupName, invitedBy, userId, inviteeContact, channel, token,
                answer, expiresAt, createdAt);
    }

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
