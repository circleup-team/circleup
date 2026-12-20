package com.circleup.auth.exception;

import java.util.Objects;

/**
 * Exception thrown when authentication fails or a refresh token is invalid, expired, or revoked.
 */
public class AuthUnauthorizedException extends RuntimeException {

    private final String code;

    public AuthUnauthorizedException(String code, String message) {
        super(Objects.requireNonNull(message, "message must not be null"));
        if (code == null || code.isBlank()) {
            throw new IllegalArgumentException("code must not be blank");
        }
        this.code = code;
    }

    public String getCode() {
        return code;
    }
}

