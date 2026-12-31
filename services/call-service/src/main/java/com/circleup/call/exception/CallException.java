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
        /** There is no call with that ID. gRPC: NOT_FOUND. */
        NOT_FOUND(HttpStatus.NOT_FOUND),
        /**
         * The group already has a call that has not ended, or the call is not in a state that allows
         * the request (it has ended, is full, or the user is not in it). gRPC: ALREADY_EXISTS for
         * StartCall, FAILED_PRECONDITION otherwise.
         */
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
    private final String code;

    public CallException(Reason reason, String message) {
        this(reason, null, message, null);
    }

    public CallException(Reason reason, String message, Throwable cause) {
        this(reason, null, message, cause);
    }

    /** @param code one of {@code ErrorCodes}, for a client that has to tell refusals apart */
    public CallException(Reason reason, String code, String message) {
        this(reason, code, message, null);
    }

    private CallException(Reason reason, String code, String message, Throwable cause) {
        super(message, cause);
        this.reason = Objects.requireNonNull(reason, "reason must not be null");
        this.code = code;
    }

    public Reason getReason() {
        return reason;
    }

    /** One of {@code ErrorCodes}, or null. */
    public String getCode() {
        return code;
    }
}
