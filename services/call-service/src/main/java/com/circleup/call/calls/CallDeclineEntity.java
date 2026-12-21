package com.circleup.call.calls;

import jakarta.persistence.Column;
import jakarta.persistence.Embeddable;
import jakarta.persistence.EmbeddedId;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import java.io.Serializable;
import java.time.Instant;
import java.util.UUID;

/**
 * Row of {@code call_declines}: a member who turned down the ring of a call (FR-CALL-04).
 */
@Entity
@Table(name = "call_declines")
public class CallDeclineEntity {

    @EmbeddedId
    private Key id;

    @Column(name = "declined_at", nullable = false, updatable = false)
    private Instant declinedAt;

    protected CallDeclineEntity() {
        // For JPA.
    }

    public CallDeclineEntity(UUID callId, UUID userId, Instant declinedAt) {
        this.id = new Key(callId, userId);
        this.declinedAt = declinedAt;
    }

    public UUID getUserId() {
        return id.userId;
    }

    public Instant getDeclinedAt() {
        return declinedAt;
    }

    @Embeddable
    public record Key(
            @Column(name = "call_id", nullable = false, updatable = false) UUID callId,
            @Column(name = "user_id", nullable = false, updatable = false) UUID userId
    ) implements Serializable {
    }
}
