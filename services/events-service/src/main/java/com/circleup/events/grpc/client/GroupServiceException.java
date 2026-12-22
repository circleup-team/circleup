package com.circleup.events.grpc.client;

import io.grpc.StatusRuntimeException;

/**
 * Group Service could not answer a call: it is down, too slow, or refused it.
 */
public class GroupServiceException extends RuntimeException {

    public GroupServiceException(String method, StatusRuntimeException cause) {
        super("Group Service " + method + " failed with " + cause.getStatus().getCode(), cause);
    }

    /** Group Service answered with something that cannot be used. */
    public GroupServiceException(String method, IllegalArgumentException cause) {
        super("Group Service " + method + " gave an answer that is not valid: " + cause.getMessage(), cause);
    }
}
