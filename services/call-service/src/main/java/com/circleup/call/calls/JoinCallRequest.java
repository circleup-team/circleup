package com.circleup.call.calls;

/**
 * Optional body of {@code POST /api/v1/calls/{callId}/join}: how the user's microphone and camera
 * start out.
 *
 * @param muted   null means unmuted
 * @param videoOn null means on in a video call where video is allowed, off otherwise
 */
public record JoinCallRequest(
        Boolean muted,
        Boolean videoOn
) {

    public static final JoinCallRequest DEFAULTS = new JoinCallRequest(null, null);
}
