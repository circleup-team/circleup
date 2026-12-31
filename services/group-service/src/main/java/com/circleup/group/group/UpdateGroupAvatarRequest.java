package com.circleup.group.group;

import jakarta.validation.constraints.Size;

/**
 * Request payload for setting or clearing a group's profile photo
 * ({@code PUT /api/groups/{groupId}/avatar}).
 */
public record UpdateGroupAvatarRequest(
        @Size(max = 512, message = "avatarUrl must not exceed 512 characters")
        String avatarUrl
) {
}
