package com.circleup.auth.dto;

/**
 * Optional request body for {@code POST /api/v1/auth/logout}.
 * When {@code refreshToken} is omitted or blank, all active refresh tokens for the authenticated
 * user are revoked.
 */
public record LogoutRequest(
        String refreshToken
) {
}

