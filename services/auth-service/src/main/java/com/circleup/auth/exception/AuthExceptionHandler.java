package com.circleup.auth.exception;

import com.circleup.common.error.ApiError;
import com.circleup.common.error.GlobalExceptionHandler;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

/**
 * Translates Auth Service domain exceptions and delegates standard exceptions to Person A's
 * shared {@link GlobalExceptionHandler} / {@link ApiError} contract.
 */
@RestControllerAdvice
public class AuthExceptionHandler extends GlobalExceptionHandler {

    private final Clock clock;

    public AuthExceptionHandler() {
        this(Clock.systemUTC());
    }

    public AuthExceptionHandler(Clock clock) {
        super(clock);
        this.clock = clock;
    }

    @ExceptionHandler(AuthRuleViolationException.class)
    public ResponseEntity<ApiError> handleRuleViolation(
            AuthRuleViolationException ex,
            HttpServletRequest request
    ) {
        String path = request != null ? request.getRequestURI() : "";
        ApiError body = new ApiError(
                Instant.now(clock),
                ex.getStatus().value(),
                ex.getCode(),
                ex.getMessage(),
                path,
                List.of()
        );
        return ResponseEntity.status(ex.getStatus()).body(body);
    }

    @ExceptionHandler(AccessDeniedException.class)
    public ResponseEntity<ApiError> handleAccessDenied(
            AccessDeniedException ex,
            HttpServletRequest request
    ) {
        String path = request != null ? request.getRequestURI() : "";
        return ResponseEntity.status(HttpStatus.FORBIDDEN)
                .body(ApiError.of(Instant.now(clock), HttpStatus.FORBIDDEN, "Access denied", path));
    }
}

