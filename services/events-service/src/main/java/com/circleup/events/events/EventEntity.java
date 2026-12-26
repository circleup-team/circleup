package com.circleup.events.events;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

/**
 * Row of the {@code events} table in {@code events_db}.
 */
@Entity
@Table(name = "events")
public class EventEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @Column(name = "group_id", nullable = false, updatable = false)
    private UUID groupId;

    @Column(name = "title", nullable = false, length = 200)
    private String title;

    @Column(name = "description", length = 2000)
    private String description;

    @Column(name = "location", length = 500)
    private String location;

    @Column(name = "latitude")
    private Double latitude;

    @Column(name = "longitude")
    private Double longitude;

    @Column(name = "starts_at", nullable = false)
    private Instant startsAt;

    @Column(name = "ends_at")
    private Instant endsAt;

    @Enumerated(EnumType.STRING)
    @Column(name = "status", nullable = false, length = 16)
    private EventStatus status;

    @Column(name = "created_by", nullable = false, updatable = false)
    private UUID createdBy;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    @Column(name = "cancelled_at")
    private Instant cancelledAt;

    protected EventEntity() {
        // For JPA.
    }

    /** A new, scheduled event. */
    public EventEntity(UUID groupId, EventDetails details, UUID createdBy, Instant now) {
        this.groupId = groupId;
        this.status = EventStatus.SCHEDULED;
        this.createdBy = createdBy;
        this.createdAt = now;
        apply(details, now);
    }

    public boolean isCancelled() {
        return status == EventStatus.CANCELLED;
    }

    /** True once the event's start time has come. */
    public boolean hasStarted(Instant now) {
        return !startsAt.isAfter(now);
    }

    /** True while the event is scheduled and has not ended: when it can still be called off. */
    public boolean isScheduledAndNotOver(Instant now) {
        return !isCancelled() && (endsAt != null ? endsAt : startsAt).isAfter(now);
    }

    /** Replaces what the organiser can edit. */
    public void apply(EventDetails details, Instant now) {
        this.title = details.title();
        this.description = details.description();
        this.location = details.location();
        this.latitude = details.latitude();
        this.longitude = details.longitude();
        this.startsAt = details.startsAt();
        this.endsAt = details.endsAt();
        this.updatedAt = now;
    }

    /**
     * @throws IllegalStateException if the event is already cancelled
     */
    public void cancel(Instant now) {
        if (isCancelled()) {
            throw new IllegalStateException("Event " + id + " is already cancelled");
        }
        status = EventStatus.CANCELLED;
        cancelledAt = now;
        updatedAt = now;
    }

    public UUID getId() {
        return id;
    }

    public UUID getGroupId() {
        return groupId;
    }

    public String getTitle() {
        return title;
    }

    public String getDescription() {
        return description;
    }

    public String getLocation() {
        return location;
    }

    public Double getLatitude() {
        return latitude;
    }

    public Double getLongitude() {
        return longitude;
    }

    public Instant getStartsAt() {
        return startsAt;
    }

    public Instant getEndsAt() {
        return endsAt;
    }

    public EventStatus getStatus() {
        return status;
    }

    public UUID getCreatedBy() {
        return createdBy;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }

    public Instant getCancelledAt() {
        return cancelledAt;
    }
}
