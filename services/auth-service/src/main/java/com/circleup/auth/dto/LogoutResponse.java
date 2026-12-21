package com.circleup.auth.dto;

import java.time.Instant;

/**
 * Response returned after revoking refresh tokens on {@code POST /api/v1/auth/logout}.
 */
public record LogoutResponse(
        String message,
        Instant revokedAt
) {
}

