package com.circleup.auth.exception;

import com.circleup.common.error.ApiError;
import com.circleup.common.error.GlobalExceptionHandler;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import org.springframework.dao.DataIntegrityViolationException;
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
        return buildErrorResponse(ex.getStatus(), ex.getCode(), ex.getMessage(), request);
    }

    @ExceptionHandler(AuthConflictException.class)
    public ResponseEntity<ApiError> handleConflict(
            AuthConflictException ex,
            HttpServletRequest request
    ) {
        return buildErrorResponse(HttpStatus.CONFLICT, ex.getCode(), ex.getMessage(), request);
    }

    @ExceptionHandler(DataIntegrityViolationException.class)
    public ResponseEntity<ApiError> handleDataIntegrityViolation(
            DataIntegrityViolationException ex,
            HttpServletRequest request
    ) {
        Throwable mostSpecific = ex.getMostSpecificCause();
        String detail = mostSpecific != null && mostSpecific.getMessage() != null
                ? mostSpecific.getMessage().toLowerCase(java.util.Locale.ROOT)
                : "";
        if (detail.contains("uk_users_email")) {
            return buildErrorResponse(HttpStatus.CONFLICT, "DUPLICATE_EMAIL", "Email is already registered", request);
        }
        if (detail.contains("uk_users_phone")) {
            return buildErrorResponse(
                    HttpStatus.CONFLICT, "DUPLICATE_PHONE", "Phone number is already registered", request);
        }
        return buildErrorResponse(
                HttpStatus.CONFLICT,
                "DUPLICATE_ACCOUNT",
                "An account with this email or phone already exists",
                request
        );
    }

    @ExceptionHandler(AuthUnauthorizedException.class)
    public ResponseEntity<ApiError> handleUnauthorized(
            AuthUnauthorizedException ex,
            HttpServletRequest request
    ) {
        return buildErrorResponse(HttpStatus.UNAUTHORIZED, ex.getCode(), ex.getMessage(), request);
    }

    @ExceptionHandler(AuthNotFoundException.class)
    public ResponseEntity<ApiError> handleNotFound(
            AuthNotFoundException ex,
            HttpServletRequest request
    ) {
        return buildErrorResponse(HttpStatus.NOT_FOUND, "USER_NOT_FOUND", ex.getMessage(), request);
    }

    @ExceptionHandler(AccountBlockedException.class)
    public ResponseEntity<ApiError> handleAccountBlocked(
            AccountBlockedException ex,
            HttpServletRequest request
    ) {
        return buildErrorResponse(HttpStatus.FORBIDDEN, ex.getCode(), ex.getMessage(), request);
    }

    @ExceptionHandler(AccountLockedException.class)
    public ResponseEntity<ApiError> handleAccountLocked(
            AccountLockedException ex,
            HttpServletRequest request
    ) {
        return buildErrorResponse(HttpStatus.TOO_MANY_REQUESTS, ex.getCode(), ex.getMessage(), request);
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

    private ResponseEntity<ApiError> buildErrorResponse(
            HttpStatus status,
            String code,
            String message,
            HttpServletRequest request
    ) {
        String path = request != null ? request.getRequestURI() : "";
        ApiError body = new ApiError(
                Instant.now(clock),
                status.value(),
                code,
                message,
                path,
                List.of()
        );
        return ResponseEntity.status(status).body(body);
    }
}
