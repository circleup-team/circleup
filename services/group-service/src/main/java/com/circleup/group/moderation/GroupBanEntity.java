package com.circleup.group.moderation;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.IdClass;
import jakarta.persistence.PrePersist;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;

/**
 * Banned user record preventing re-entry into a group until unbanned by the group owner (#9).
 */
@Entity
@Table(name = "group_bans")
@IdClass(GroupBanId.class)
public class GroupBanEntity {

    @Id
    @Column(name = "group_id", nullable = false, updatable = false)
    private UUID groupId;

    @Id
    @Column(name = "user_id", nullable = false, updatable = false)
    private UUID userId;

    @Column(name = "banned_by", nullable = false, updatable = false)
    private UUID bannedBy;

    @Column(name = "reason", length = 500)
    private String reason;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    protected GroupBanEntity() {
    }

    public GroupBanEntity(UUID groupId, UUID userId, UUID bannedBy, String reason, Instant createdAt) {
        this.groupId = Objects.requireNonNull(groupId, "groupId must not be null");
        this.userId = Objects.requireNonNull(userId, "userId must not be null");
        this.bannedBy = Objects.requireNonNull(bannedBy, "bannedBy must not be null");
        this.reason = reason;
        this.createdAt = createdAt;
    }

    @PrePersist
    void onCreate() {
        if (createdAt == null) {
            createdAt = Instant.now();
        }
    }

    public UUID getGroupId() {
        return groupId;
    }

    public UUID getUserId() {
        return userId;
    }

    public UUID getBannedBy() {
        return bannedBy;
    }

    public String getReason() {
        return reason;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }
}
