package com.circleup.events.reminders;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

/**
 * Row of the {@code event_reminders} table: a reminder that goes out {@code offsetMinutes} before
 * its event starts. {@code remindAt} follows the event's start time; {@code sentAt} is set once the
 * reminder has been handled.
 */
@Entity
@Table(name = "event_reminders")
public class EventReminderEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @Column(name = "event_id", nullable = false, updatable = false)
    private UUID eventId;

    @Column(name = "offset_minutes", nullable = false, updatable = false)
    private int offsetMinutes;

    @Column(name = "remind_at", nullable = false)
    private Instant remindAt;

    @Column(name = "sent_at")
    private Instant sentAt;

    protected EventReminderEntity() {
        // For JPA.
    }

    public EventReminderEntity(UUID eventId, int offsetMinutes, Instant remindAt) {
        this.eventId = eventId;
        this.offsetMinutes = offsetMinutes;
        this.remindAt = remindAt;
    }

    public UUID getId() {
        return id;
    }

    public UUID getEventId() {
        return eventId;
    }

    public int getOffsetMinutes() {
        return offsetMinutes;
    }

    public Instant getRemindAt() {
        return remindAt;
    }

    public Instant getSentAt() {
        return sentAt;
    }

    public boolean isSent() {
        return sentAt != null;
    }
}
