package com.circleup.events.events;

/**
 * Values of {@code events.status}. An event that has taken place stays {@link #SCHEDULED}: whether
 * it is upcoming or past follows from its times.
 */
public enum EventStatus {
    SCHEDULED,
    CANCELLED
}
