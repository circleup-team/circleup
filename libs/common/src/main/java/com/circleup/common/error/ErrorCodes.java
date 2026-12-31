package com.circleup.common.error;

/**
 * Codes sent in {@link ApiError#error()} where a client has to tell cases of one HTTP status apart.
 * Everything else carries the HTTP reason phrase there. Listed in {@code docs/architecture.md}.
 */
public final class ErrorCodes {

    /** 403: the privacy setting of the other person does not let the caller message them. */
    public static final String DM_NOT_ALLOWED = "DM_NOT_ALLOWED";
    /** 403: the privacy setting of the other person does not let the caller call them. */
    public static final String CALL_NOT_ALLOWED = "CALL_NOT_ALLOWED";
    /** 403: one of the two blocked the other. */
    public static final String USER_BLOCKED = "USER_BLOCKED";
    /** 409: the caller already has an open friend request to this address or person. */
    public static final String REQUEST_ALREADY_PENDING = "REQUEST_ALREADY_PENDING";
    /** 409: the two are friends already. */
    public static final String ALREADY_FRIENDS = "ALREADY_FRIENDS";
    /** 422: a friend request to oneself. */
    public static final String CANNOT_ADD_SELF = "CANNOT_ADD_SELF";
    /** 429: over the hourly limit. */
    public static final String TOO_MANY_REQUESTS = "TOO_MANY_REQUESTS";

    private ErrorCodes() {
    }
}
