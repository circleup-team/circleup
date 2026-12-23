package com.circleup.group.admin;

import jakarta.validation.constraints.Size;

/**
 * Optional request body for freezing a group as an administrator (FR-GRP-12).
 */
public record FreezeGroupRequest(
        @Size(max = 500, message = "reason must not exceed 500 characters")
        String reason
) {
}
