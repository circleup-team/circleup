package com.circleup.events.grpc.client;

import io.grpc.Status;
import io.grpc.StatusRuntimeException;

/**
 * Call Service refused a call or could not answer it. {@link #getCode()} says which.
 */
public class CallServiceException extends RuntimeException {

    private final Status.Code code;
    private final String description;

    public CallServiceException(String method, StatusRuntimeException cause) {
        super("Call Service " + method + " failed with " + cause.getStatus().getCode(), cause);
        this.code = cause.getStatus().getCode();
        this.description = cause.getStatus().getDescription();
    }

    /** Call Service answered with something that cannot be used. */
    public CallServiceException(String method, IllegalArgumentException cause) {
        super("Call Service " + method + " gave an answer that is not valid: " + cause.getMessage(), cause);
        this.code = Status.Code.INTERNAL;
        this.description = null;
    }

    public Status.Code getCode() {
        return code;
    }

    /** Call Service's reason, written for the user for PERMISSION_DENIED; may be null. */
    public String getDescription() {
        return description;
    }
}
