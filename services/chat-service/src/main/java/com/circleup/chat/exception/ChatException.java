package com.circleup.chat.exception;

import java.util.Objects;
import org.springframework.http.HttpStatus;

/**
 * A chat request that was refused or could not be done. The message is safe to show to the user.
 * {@link Reason} lets the REST and gRPC layers each pick their own status code.
 */
public class ChatException extends RuntimeException {

    public enum Reason {
        /** The message or a paging value is not valid, e.g. too long (R-CHAT-2). */
        BAD_REQUEST(HttpStatus.BAD_REQUEST),
        /** Not a member of the group, or chat is turned off (R-CHAT-1). */
        FORBIDDEN(HttpStatus.FORBIDDEN),
        /** There is no such message in the group. */
        NOT_FOUND(HttpStatus.NOT_FOUND),
        /** The member sent more messages this minute than R-CHAT-3 allows. */
        TOO_MANY_REQUESTS(HttpStatus.TOO_MANY_REQUESTS),
        /** Group Service could not be reached. */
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

    public ChatException(Reason reason, String message) {
        this(reason, null, message, null);
    }

    public ChatException(Reason reason, String message, Throwable cause) {
        this(reason, null, message, cause);
    }

    /** @param code one of {@code ErrorCodes}, for a client that has to tell refusals apart */
    public ChatException(Reason reason, String code, String message) {
        this(reason, code, message, null);
    }

    private ChatException(Reason reason, String code, String message, Throwable cause) {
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
