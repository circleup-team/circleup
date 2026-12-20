package com.circleup.auth.dto;

import java.util.UUID;

/**
 * Verified caller identity returned by {@code AuthService.verifyToken} for APISIX forward-auth.
 */
public record VerifiedUserDto(
        UUID userId,
        String role,
        String region,
        String orgId
) {
}

