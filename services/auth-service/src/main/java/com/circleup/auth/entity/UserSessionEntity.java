package com.circleup.auth.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.PostLoad;
import jakarta.persistence.PostPersist;
import jakarta.persistence.Table;
import jakarta.persistence.Transient;
import java.time.Instant;
import java.util.UUID;
import org.springframework.data.domain.Persistable;

/** One sign-in on one device; its refresh tokens carry its ID. */
@Entity
@Table(name = "user_sessions")
public class UserSessionEntity implements Persistable<UUID> {

    public static final int MAX_USER_AGENT = 400;

    @Id
    private UUID id;

    @Column(name = "user_id", nullable = false, updatable = false)
    private UUID userId;

    @Column(name = "user_agent", length = MAX_USER_AGENT, updatable = false)
    private String userAgent;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "last_used_at", nullable = false)
    private Instant lastUsedAt;

    @Transient
    private boolean isNew;

    protected UserSessionEntity() {
    }

    public UserSessionEntity(UUID userId, String userAgent, Instant now) {
        this.id = UUID.randomUUID();
        this.userId = userId;
        this.userAgent = userAgent;
        this.createdAt = now;
        this.lastUsedAt = now;
        this.isNew = true;
    }

    @PostLoad
    @PostPersist
    void markStored() {
        isNew = false;
    }

    @Override
    public boolean isNew() {
        return isNew;
    }

    @Override
    public UUID getId() {
        return id;
    }

    public UUID getUserId() {
        return userId;
    }

    public String getUserAgent() {
        return userAgent;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getLastUsedAt() {
        return lastUsedAt;
    }
}
