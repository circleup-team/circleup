package com.circleup.auth.dto;

import com.circleup.auth.entity.UserStatus;
import jakarta.validation.constraints.NotNull;

/**
 * Request body for {@code PATCH /api/v1/admin/users/{userId}/status}.
 */
public record UpdateUserStatusRequest(
        @NotNull(message = "status is required")
        UserStatus status
) {
}
