package com.circleup.auth.rules;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;

/**
 * Request payload for {@code PUT /api/v1/admin/auth/rules/{scope}/{scopeId}}.
 */
public record UpdateAuthRulesRequest(
        @Min(value = 1, message = "minAge must be at least 1")
        @Max(value = 150, message = "minAge must not exceed 150")
        Integer minAge,

        @Min(value = 1, message = "maxAge must be at least 1")
        @Max(value = 150, message = "maxAge must not exceed 150")
        Integer maxAge,

        Boolean registrationEnabled
) {
}

