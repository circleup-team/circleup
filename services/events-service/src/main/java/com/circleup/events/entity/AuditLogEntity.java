package com.circleup.events.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

/**
 * Row of the {@code audit_log} table in {@code events_db}: who changed what, from which value to
 * which, and when. Rows are only ever added.
 */
@Entity
@Table(name = "audit_log")
public class AuditLogEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @Column(name = "actor_id", nullable = false, updatable = false)
    private UUID actorId;

    @Column(name = "action", nullable = false, updatable = false, length = 64)
    private String action;

    @Column(name = "target_scope", nullable = false, updatable = false, length = 16)
    private String targetScope;

    @Column(name = "target_scope_id", nullable = false, updatable = false, length = 128)
    private String targetScopeId;

    @Column(name = "old_value", updatable = false, columnDefinition = "TEXT")
    private String oldValue;

    @Column(name = "new_value", nullable = false, updatable = false, columnDefinition = "TEXT")
    private String newValue;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    protected AuditLogEntity() {
        // For JPA.
    }

    /**
     * @param oldValue JSON of the replaced value; null if there was none
     * @param newValue JSON of the new value
     */
    public AuditLogEntity(
            UUID actorId,
            String action,
            String targetScope,
            String targetScopeId,
            String oldValue,
            String newValue,
            Instant createdAt
    ) {
        this.actorId = actorId;
        this.action = action;
        this.targetScope = targetScope;
        this.targetScopeId = targetScopeId;
        this.oldValue = oldValue;
        this.newValue = newValue;
        this.createdAt = createdAt;
    }

    public UUID getId() {
        return id;
    }

    public UUID getActorId() {
        return actorId;
    }

    public String getAction() {
        return action;
    }

    public String getTargetScope() {
        return targetScope;
    }

    public String getTargetScopeId() {
        return targetScopeId;
    }

    public String getOldValue() {
        return oldValue;
    }

    public String getNewValue() {
        return newValue;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }
}
