package com.circleup.group.blocks;

import jakarta.persistence.Column;
import jakarta.persistence.EmbeddedId;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;

/**
 * JPA entity mapped to {@code user_blocks} representing a silent directional user block.
 */
@Entity
@Table(name = "user_blocks")
public class UserBlockEntity {

    @EmbeddedId
    private UserBlockId id;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    protected UserBlockEntity() {
    }

    public UserBlockEntity(UUID blockerId, UUID blockedId, Instant createdAt) {
        this.id = new UserBlockId(blockerId, blockedId);
        this.createdAt = Objects.requireNonNull(createdAt, "createdAt must not be null");
    }

    public UserBlockId getId() {
        return id;
    }

    public UUID getBlockerId() {
        return id != null ? id.getBlockerId() : null;
    }

    public UUID getBlockedId() {
        return id != null ? id.getBlockedId() : null;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }
}
