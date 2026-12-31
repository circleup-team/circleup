package com.circleup.group.moderation;

import jakarta.validation.constraints.Size;

/**
 * Optional reason when banning a user from a group (#9).
 */
public record BanMemberRequest(
        @Size(max = 500, message = "reason must not exceed 500 characters")
        String reason
) {
}
