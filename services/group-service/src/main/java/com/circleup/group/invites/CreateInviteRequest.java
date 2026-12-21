package com.circleup.group.invites;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.UUID;

/**
 * Request payload for creating a link, email, or phone group invite.
 */
public record CreateInviteRequest(
        @NotNull(message = "channel is required")
        InviteChannel channel,

        @Size(max = 255, message = "contact must not exceed 255 characters")
        String contact,

        UUID inviteeUserId,

        Instant expiresAt,

        Integer expiresInHours
) {
}
