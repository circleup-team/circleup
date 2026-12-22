package com.circleup.location.rules;

import com.circleup.common.error.ApiError;
import com.circleup.common.error.GlobalExceptionHandler;
import org.springframework.core.MethodParameter;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.http.MediaType;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyAdvice;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

@RestControllerAdvice
public class LocationExceptionHandler extends GlobalExceptionHandler implements ResponseBodyAdvice<Object> {
    @Override
    public boolean supports(MethodParameter type, Class<? extends HttpMessageConverter<?>> converter) {
        return LocationExceptionHandler.class.isAssignableFrom(type.getContainingClass())
                || GlobalExceptionHandler.class.isAssignableFrom(type.getDeclaringClass());
    }

    @Override
    public Object beforeBodyWrite(Object body, MethodParameter type, MediaType mediaType,
                                  Class<? extends HttpMessageConverter<?>> converter,
                                  ServerHttpRequest request, ServerHttpResponse response) {
        return body instanceof ApiError error ? LocationError.from(error) : body;
    }

    @ExceptionHandler(RedisConnectionFailureException.class)
    public ResponseEntity<ApiError> cacheUnavailable(HttpServletRequest req) {
        return error(HttpStatus.SERVICE_UNAVAILABLE, "Rule cache unavailable", req);
    }

    @ExceptionHandler(LocationRuleViolation.class)
    public ResponseEntity<LocationError> violation(LocationRuleViolation ex, HttpServletRequest req) {
        ApiError details = ApiError.of(HttpStatus.valueOf(422), ex.getMessage(), req.getRequestURI());
        return ResponseEntity.status(422).body(new LocationError(details, ex.code()));
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<ApiError> invalidBody(HttpServletRequest req) {
        return error(HttpStatus.BAD_REQUEST, "Invalid location payload", req);
    }

    @ExceptionHandler(AccessDeniedException.class)
    public ResponseEntity<ApiError> forbidden(HttpServletRequest req) {
        return error(HttpStatus.FORBIDDEN, "Access denied", req);
    }

    @ExceptionHandler(org.springframework.web.server.ResponseStatusException.class)
    public ResponseEntity<ApiError> lifecycle(org.springframework.web.server.ResponseStatusException ex,
                                              HttpServletRequest req) {
        var status = HttpStatus.valueOf(ex.getStatusCode().value());
        return error(status, status.getReasonPhrase(), req);
    }

    private ResponseEntity<ApiError> error(HttpStatus status, String message, HttpServletRequest req) {
        return ResponseEntity.status(status).body(ApiError.of(status, message, req.getRequestURI()));
    }
}
