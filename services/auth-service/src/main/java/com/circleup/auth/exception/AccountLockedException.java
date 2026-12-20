package com.circleup.auth.exception;

import java.util.Objects;

/**
 * Exception thrown when too many consecutive failed login attempts trigger a temporary lockout.
 */
public class AccountLockedException extends RuntimeException {

    private final String code;

    public AccountLockedException(String code, String message) {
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

