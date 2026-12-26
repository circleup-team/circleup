package com.circleup.chat.messages;

/**
 * How a call between two people went. The caller is the message's sender.
 *
 * @param durationSeconds how long they talked; 0 unless answered
 */
public record CallInfo(boolean video, Outcome outcome, int durationSeconds) {

    public enum Outcome {
        ANSWERED,
        /** The other one did not pick up. */
        MISSED,
        DECLINED,
        /** The caller hung up before the other one picked up. */
        CANCELLED
    }
}
