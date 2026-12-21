package com.circleup.auth.exception;

import java.util.Objects;

/**
 * Exception thrown when a {@code BLOCKED} user attempts to log in or refresh tokens.
 */
public class AccountBlockedException extends RuntimeException {

    private final String code;

    public AccountBlockedException(String code, String message) {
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

