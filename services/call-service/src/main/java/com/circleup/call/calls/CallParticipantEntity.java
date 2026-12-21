package com.circleup.call.calls;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

/**
 * Row of {@code call_participants}: one stay of one user in a call. Someone who leaves and joins
 * again gets a new row; a user has at most one row without {@code left_at} per call.
 */
@Entity
@Table(name = "call_participants")
public class CallParticipantEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @Column(name = "call_id", nullable = false, updatable = false)
    private UUID callId;

    @Column(name = "user_id", nullable = false, updatable = false)
    private UUID userId;

    @Column(name = "joined_at", nullable = false, updatable = false)
    private Instant joinedAt;

    @Column(name = "left_at")
    private Instant leftAt;

    @Column(name = "muted", nullable = false)
    private boolean muted;

    @Column(name = "video_on", nullable = false)
    private boolean videoOn;

    protected CallParticipantEntity() {
        // For JPA.
    }

    public CallParticipantEntity(UUID callId, UUID userId, Instant joinedAt, boolean muted, boolean videoOn) {
        this.callId = callId;
        this.userId = userId;
        this.joinedAt = joinedAt;
        this.muted = muted;
        this.videoOn = videoOn;
    }

    public boolean isPresent() {
        return leftAt == null;
    }

    public void leave(Instant now) {
        if (leftAt == null) {
            leftAt = now;
        }
    }

    public void setMuted(boolean muted) {
        this.muted = muted;
    }

    public void setVideoOn(boolean videoOn) {
        this.videoOn = videoOn;
    }

    public UUID getId() {
        return id;
    }

    public UUID getCallId() {
        return callId;
    }

    public UUID getUserId() {
        return userId;
    }

    public Instant getJoinedAt() {
        return joinedAt;
    }

    public Instant getLeftAt() {
        return leftAt;
    }

    public boolean isMuted() {
        return muted;
    }

    public boolean isVideoOn() {
        return videoOn;
    }
}
