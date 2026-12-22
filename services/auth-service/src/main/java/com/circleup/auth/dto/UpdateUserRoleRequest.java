package com.circleup.auth.dto;

import com.circleup.auth.entity.UserRole;
import jakarta.validation.constraints.NotNull;

/**
 * Request body for {@code PATCH /api/v1/admin/users/{userId}/role}.
 */
public record UpdateUserRoleRequest(
        @NotNull(message = "role is required")
        UserRole role
) {
}
