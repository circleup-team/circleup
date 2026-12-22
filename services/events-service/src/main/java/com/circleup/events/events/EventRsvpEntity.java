package com.circleup.events.events;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.IdClass;
import jakarta.persistence.Table;
import java.io.Serializable;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;

/**
 * Row of the {@code event_rsvps} table: one member's answer to one event. Written only through
 * {@link EventRsvpRepository#upsert}, so that two answers at once cannot clash on the key.
 */
@Entity
@Table(name = "event_rsvps")
@IdClass(EventRsvpEntity.Key.class)
public class EventRsvpEntity {

    @Id
    @Column(name = "event_id", nullable = false, updatable = false)
    private UUID eventId;

    @Id
    @Column(name = "user_id", nullable = false, updatable = false)
    private UUID userId;

    @Enumerated(EnumType.STRING)
    @Column(name = "response", nullable = false, length = 16)
    private RsvpResponse response;

    @Column(name = "responded_at", nullable = false)
    private Instant respondedAt;

    protected EventRsvpEntity() {
        // For JPA.
    }

    public UUID getEventId() {
        return eventId;
    }

    public UUID getUserId() {
        return userId;
    }

    public RsvpResponse getResponse() {
        return response;
    }

    public Instant getRespondedAt() {
        return respondedAt;
    }

    /** Primary key of {@link EventRsvpEntity}. */
    public static class Key implements Serializable {

        private UUID eventId;
        private UUID userId;

        protected Key() {
            // For JPA.
        }

        public Key(UUID eventId, UUID userId) {
            this.eventId = eventId;
            this.userId = userId;
        }

        @Override
        public boolean equals(Object other) {
            return other instanceof Key key && Objects.equals(eventId, key.eventId) && Objects.equals(userId, key.userId);
        }

        @Override
        public int hashCode() {
            return Objects.hash(eventId, userId);
        }
    }
}
