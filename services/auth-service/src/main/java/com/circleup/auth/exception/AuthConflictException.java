package com.circleup.auth.exception;

import java.util.Objects;

/**
 * Exception thrown when user registration conflicts with existing email or phone records.
 */
public class AuthConflictException extends RuntimeException {

    private final String code;

    public AuthConflictException(String code, String message) {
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

