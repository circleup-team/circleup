package com.circleup.group.group;

import jakarta.validation.constraints.NotNull;
import java.util.UUID;

/**
 * Request payload for transferring group ownership to an existing group member.
 */
public record TransferOwnershipRequest(
        @NotNull(message = "newOwnerId is required")
        UUID newOwnerId
) {
}
