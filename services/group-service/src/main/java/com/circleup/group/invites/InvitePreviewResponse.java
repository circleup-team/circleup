package com.circleup.group.invites;

import java.time.Instant;
import java.util.UUID;

/**
 * Public-safe invite preview exposing only group summary, effective status, and expiration
 * without leaking {@code invitedBy}, {@code inviteeUserId}, or {@code inviteeContact}.
 */
public record InvitePreviewResponse(
        UUID groupId,
        String groupName,
        String groupDescription,
        long memberCount,
        InviteStatus status,
        Instant expiresAt
) {
}
