package com.circleup.group.friends;

import org.springframework.http.HttpStatus;

/** A refused friend action. The message is safe to show, the code is one of {@code ErrorCodes} or null. */
public class FriendException extends RuntimeException {

    private final HttpStatus status;
    private final String code;

    public FriendException(HttpStatus status, String code, String message) {
        super(message);
        this.status = status;
        this.code = code;
    }

    public HttpStatus getStatus() {
        return status;
    }

    public String getCode() {
        return code;
    }
}
