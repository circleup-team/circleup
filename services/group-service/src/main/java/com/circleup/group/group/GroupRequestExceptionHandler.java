package com.circleup.group.group;

import com.circleup.common.error.ApiError;
import com.circleup.group.admin.AdminGroupController;
import com.circleup.group.blocks.UserBlockController;
import com.circleup.group.friends.FriendController;
import com.circleup.group.friends.PrivacyController;
import com.circleup.group.invites.InviteController;
import com.circleup.group.notifications.NotificationController;
import com.circleup.group.reports.AdminReportController;
import com.circleup.group.reports.ReportController;
import com.circleup.group.rules.AdminRulesController;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Clock;
import java.time.Instant;
import java.util.Objects;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

/**
 * Translates Spring MVC request binding and deserialization errors for {@link GroupController},
 * {@link InviteController}, {@link NotificationController}, report, and admin controllers into
 * standard {@link ApiError} payloads alongside {@code GlobalExceptionHandler}.
 */
@Order(Ordered.HIGHEST_PRECEDENCE)
@RestControllerAdvice(assignableTypes = {
        GroupController.class,
        InviteController.class,
        NotificationController.class,
        ReportController.class,
        AdminReportController.class,
        AdminGroupController.class,
        AdminRulesController.class,
        UserBlockController.class,
        FriendController.class,
        PrivacyController.class
})
public class GroupRequestExceptionHandler {

    private final Clock clock;

    public GroupRequestExceptionHandler() {
        this(Clock.systemUTC());
    }

    public GroupRequestExceptionHandler(Clock clock) {
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<ApiError> handleUnreadableBody(
            HttpMessageNotReadableException ex,
            HttpServletRequest request
    ) {
        return badRequest("Malformed JSON request body", request);
    }

    @ExceptionHandler(MethodArgumentTypeMismatchException.class)
    public ResponseEntity<ApiError> handleTypeMismatch(
            MethodArgumentTypeMismatchException ex,
            HttpServletRequest request
    ) {
        return badRequest("Invalid value for parameter '" + ex.getName() + "'", request);
    }

    @ExceptionHandler(MissingServletRequestParameterException.class)
    public ResponseEntity<ApiError> handleMissingParam(
            MissingServletRequestParameterException ex,
            HttpServletRequest request
    ) {
        return badRequest("Missing required parameter '" + ex.getParameterName() + "'", request);
    }

    private ResponseEntity<ApiError> badRequest(String message, HttpServletRequest request) {
        String path = request != null ? request.getRequestURI() : "";
        return ResponseEntity.badRequest()
                .body(ApiError.of(Instant.now(clock), HttpStatus.BAD_REQUEST, message, path));
    }
}
