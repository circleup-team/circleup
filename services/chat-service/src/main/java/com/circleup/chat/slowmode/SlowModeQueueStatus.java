package com.circleup.chat.slowmode;

/**
 * Lifecycle state of a queued message stacked under slow mode (#13).
 */
public enum SlowModeQueueStatus {
    PENDING,
    RELEASED,
    CANCELLED,
    FAILED
}
