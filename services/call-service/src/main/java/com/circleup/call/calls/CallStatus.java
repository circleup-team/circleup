package com.circleup.call.calls;

/**
 * Stage of a call. Stored by name in {@code calls.status}.
 */
public enum CallStatus {
    /** Started; the other members are being rung and nobody else has joined yet. */
    RINGING,
    /** Someone other than the caller has joined. */
    ACTIVE,
    ENDED
}
