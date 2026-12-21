package com.circleup.call.calls;

/**
 * Why a call ended. Stored by name in {@code calls.end_reason}.
 */
public enum CallEndReason {
    /** The caller or a group admin ended it for everyone (FR-CALL-06). */
    ENDED_BY_USER,
    /** The last person in the call left (FR-CALL-05). */
    EVERYONE_LEFT,
    /** Every member other than the caller declined while it rang (FR-CALL-04). */
    EVERYONE_DECLINED,
    /** LiveKit could not create the room, so nobody could have joined. */
    ROOM_FAILED,
    /** Nobody but the caller joined before the ring timed out (auto-end job). */
    NO_ANSWER,
    /** The call reached the max duration of its org and region, R-CALL-3 (auto-end job). */
    MAX_DURATION
}
