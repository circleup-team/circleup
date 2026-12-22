package com.circleup.events.events;

/**
 * How an event calls its group together (FR-EVT-06).
 */
public enum EventCallMode {
    /** Starts a group call for the event through Call Service, which rings the members. */
    CALL,
    /** Sends the members a "join now" notification through Group Service, without a call. */
    NOTIFY
}
