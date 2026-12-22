package com.circleup.events.exception;

import com.circleup.common.error.ApiError;
import com.circleup.common.error.GlobalExceptionHandler;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

/**
 * Activates the shared {@link GlobalExceptionHandler} in Events Service and adds to it.
 */
@RestControllerAdvice
public class EventsExceptionHandler extends GlobalExceptionHandler {

    /** Malformed JSON or a value of the wrong type. The shared handler would answer 500. */
    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<ApiError> handleUnreadableBody(
            HttpMessageNotReadableException ex,
            HttpServletRequest request
    ) {
        return ResponseEntity.badRequest().body(
                ApiError.of(HttpStatus.BAD_REQUEST, "Request body is missing or not valid", request.getRequestURI()));
    }

    /**
     * A path variable or query parameter, such as {@code eventId} or {@code page}, that is not a
     * valid value. The shared handler would answer 500.
     */
    @ExceptionHandler(MethodArgumentTypeMismatchException.class)
    public ResponseEntity<ApiError> handleTypeMismatch(
            MethodArgumentTypeMismatchException ex,
            HttpServletRequest request
    ) {
        return ResponseEntity.badRequest().body(
                ApiError.of(HttpStatus.BAD_REQUEST, ex.getName() + " is not valid", request.getRequestURI()));
    }

    @ExceptionHandler(EventException.class)
    public ResponseEntity<ApiError> handleEventException(EventException ex, HttpServletRequest request) {
        HttpStatus status = ex.getReason().httpStatus();
        return ResponseEntity.status(status).body(ApiError.of(status, ex.getMessage(), request.getRequestURI()));
    }
}
