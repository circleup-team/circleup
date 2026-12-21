package com.circleup.call.calls;

import java.time.Instant;

/**
 * What a client needs to connect to the call's LiveKit room (FR-CALL-03).
 *
 * @param url            WebSocket address of LiveKit, e.g. {@code wss://livekit.example.com}
 * @param token          LiveKit access token for this user and this room only
 * @param tokenExpiresAt connect before this time; LiveKit renews the token of a connected client itself
 * @param participant    the user's own stay in the call
 */
public record JoinCallResponse(
        CallDto call,
        String url,
        String roomName,
        String token,
        Instant tokenExpiresAt,
        ParticipantDto participant
) {

    /** Keeps the token out of logs. */
    @Override
    public String toString() {
        return "JoinCallResponse[call=" + call + ", url=" + url + ", roomName=" + roomName
                + ", token=<hidden>, tokenExpiresAt=" + tokenExpiresAt + ", participant=" + participant + "]";
    }
}
