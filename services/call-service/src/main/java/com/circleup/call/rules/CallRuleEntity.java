package com.circleup.call.rules;

import com.circleup.common.rules.RuleScope;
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
 * Row of the {@code rules} table in {@code call_db}: the call rules set for one scope.
 */
@Entity
@Table(name = "rules")
public class CallRuleEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @Enumerated(EnumType.STRING)
    @Column(name = "scope", nullable = false, updatable = false, length = 16)
    private RuleScope scope;

    @Column(name = "scope_id", nullable = false, updatable = false, length = 128)
    private String scopeId;

    @Column(name = "calls_enabled")
    private Boolean callsEnabled;

    @Column(name = "max_participants")
    private Integer maxParticipants;

    @Column(name = "max_duration_minutes")
    private Integer maxDurationMinutes;

    @Column(name = "video_allowed")
    private Boolean videoAllowed;

    @Column(name = "direct_calls_enabled")
    private Boolean directCallsEnabled;

    @Column(name = "updated_by")
    private UUID updatedBy;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected CallRuleEntity() {
        // For JPA.
    }

    public CallRuleEntity(RuleScope scope, String scopeId) {
        this.scope = scope;
        this.scopeId = scopeId;
    }

    public void update(CallRuleValues values, UUID actorId, Instant now) {
        callsEnabled = values.callsEnabled();
        maxParticipants = values.maxParticipants();
        maxDurationMinutes = values.maxDurationMinutes();
        videoAllowed = values.videoAllowed();
        directCallsEnabled = values.directCallsEnabled();
        updatedBy = actorId;
        updatedAt = now;
    }

    public CallRuleValues getValues() {
        return new CallRuleValues(callsEnabled, maxParticipants, maxDurationMinutes, videoAllowed, directCallsEnabled);
    }

    public UUID getId() {
        return id;
    }

    public RuleScope getScope() {
        return scope;
    }

    public String getScopeId() {
        return scopeId;
    }

    public UUID getUpdatedBy() {
        return updatedBy;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }
}
