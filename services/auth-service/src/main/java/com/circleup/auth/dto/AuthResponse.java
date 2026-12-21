package com.circleup.auth.dto;

/**
 * Response returned after successful registration, login, or refresh-token rotation.
 */
public record AuthResponse(
        String accessToken,
        String refreshToken,
        String tokenType,
        long expiresIn,
        UserSummaryDto user
) {
}

