package com.circleup.call.livekit;

/**
 * LiveKit could not be reached or refused a request.
 */
public class LiveKitException extends RuntimeException {

    public LiveKitException(String message, Throwable cause) {
        super(message, cause);
    }
}
