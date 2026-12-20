package com.circleup.auth.exception;

import java.util.Objects;
import org.springframework.http.HttpStatus;

/**
 * Domain exception thrown when an auth rule (such as R-AUTH-1 age bounds or R-AUTH-2
 * registration availability) rejects an operation.
 */
public class AuthRuleViolationException extends RuntimeException {

    private final HttpStatus status;
    private final String code;

    public AuthRuleViolationException(HttpStatus status, String code, String message) {
        super(Objects.requireNonNull(message, "message must not be null"));
        this.status = Objects.requireNonNull(status, "status must not be null");
        if (code == null || code.isBlank()) {
            throw new IllegalArgumentException("code must not be blank");
        }
        this.code = code;
    }

    public HttpStatus getStatus() {
        return status;
    }

    public String getCode() {
        return code;
    }
}

