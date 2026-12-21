package com.circleup.call.exception;

import java.util.Objects;
import org.springframework.http.HttpStatus;

/**
 * A call operation that was refused or could not be done. The message is safe to show to the user.
 * {@link Reason} lets the REST and gRPC layers each pick their own status code.
 */
public class CallException extends RuntimeException {

    public enum Reason {
        /** Not a member, calls are turned off, or video is not allowed. gRPC: PERMISSION_DENIED. */
        FORBIDDEN(HttpStatus.FORBIDDEN),
        /** The group already has a call that has not ended. gRPC: ALREADY_EXISTS. */
        CONFLICT(HttpStatus.CONFLICT),
        /** Group Service or LiveKit could not be reached. gRPC: UNAVAILABLE. */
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

    public CallException(Reason reason, String message) {
        this(reason, message, null);
    }

    public CallException(Reason reason, String message, Throwable cause) {
        super(message, cause);
        this.reason = Objects.requireNonNull(reason, "reason must not be null");
    }

    public Reason getReason() {
        return reason;
    }
}
