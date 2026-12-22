package com.circleup.location.entity;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "location_shares")
public class LocationShareEntity {
    @Id @GeneratedValue(strategy = GenerationType.UUID)
    private UUID id;
    @Column(nullable = false)
    private UUID userId;
    @Column(nullable = false)
    private UUID groupId;
    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 4)
    private ShareType type;
    private Instant startedAt;
    private Instant expiresAt;
    private Instant stoppedAt;
    private boolean active = true;

    protected LocationShareEntity() {}

    public LocationShareEntity(UUID userId, UUID groupId, ShareType type, Instant startedAt, Instant expiresAt) {
        this.userId = userId;
        this.groupId = groupId;
        this.type = type;
        this.startedAt = startedAt;
        this.expiresAt = expiresAt;
    }

    public void stop(Instant now) {
        if (active) {
            active = false;
            stoppedAt = now.isBefore(startedAt) ? startedAt : now;
        }
    }

    public UUID getId() { return id; }
    public UUID getUserId() { return userId; }
    public UUID getGroupId() { return groupId; }
    public ShareType getType() { return type; }
    public Instant getStartedAt() { return startedAt; }
    public Instant getExpiresAt() { return expiresAt; }
    public Instant getStoppedAt() { return stoppedAt; }
    public boolean isActive() { return active; }
}
