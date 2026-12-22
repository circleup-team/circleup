package com.circleup.events.exception;

import java.util.Objects;
import org.springframework.http.HttpStatus;

/**
 * An event operation that was refused or could not be done. The message is safe to show to the user.
 * {@link Reason} lets the REST and gRPC layers each pick their own status code.
 */
public class EventException extends RuntimeException {

    public enum Reason {
        /** Not a member, not allowed to manage the event, or events are turned off. gRPC: PERMISSION_DENIED. */
        FORBIDDEN(HttpStatus.FORBIDDEN),
        /** No such event, or it is in a group the user is not in. gRPC: NOT_FOUND. */
        NOT_FOUND(HttpStatus.NOT_FOUND),
        /**
         * The event is not in a state that allows the request (cancelled or already started), or the
         * group has as many upcoming events as R-EVT-2 allows. gRPC: FAILED_PRECONDITION.
         */
        CONFLICT(HttpStatus.CONFLICT),
        /** Group Service could not be reached. gRPC: UNAVAILABLE. */
        UNAVAILABLE(HttpStatus.SERVICE_UNAVAILABLE);

        private final HttpStatus httpStatus;

        Reason(HttpStatus httpStatus) {
            this.httpStatus = httpStatus;
        }

        public HttpStatus httpStatus() {
            return httpStatus;
        }
    }

    private final Reason reason;

    public EventException(Reason reason, String message) {
        this(reason, message, null);
    }

    public EventException(Reason reason, String message, Throwable cause) {
        super(message, cause);
        this.reason = Objects.requireNonNull(reason, "reason must not be null");
    }

    public Reason getReason() {
        return reason;
    }
}
