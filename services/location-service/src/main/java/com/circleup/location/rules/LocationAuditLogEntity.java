package com.circleup.location.rules;

import com.circleup.common.rules.RuleScope;
import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "audit_log")
public class LocationAuditLogEntity {
    @Id @GeneratedValue(strategy = GenerationType.UUID)
    private UUID id;
    private UUID actorId;
    @Column(length = 64)
    private String action;
    @Enumerated(EnumType.STRING)
    @Column(length = 16)
    private RuleScope targetScope;
    @Column(length = 128)
    private String targetScopeId;
    @Column(columnDefinition = "text")
    private String oldValue;
    @Column(columnDefinition = "text")
    private String newValue;
    private Instant createdAt;

    protected LocationAuditLogEntity() {}

    LocationAuditLogEntity(LocationRuleDto row, String oldValue, String newValue) {
        actorId = row.updatedBy();
        action = "LOCATION_RULES_UPDATED";
        targetScope = row.scope();
        targetScopeId = row.scopeId();
        this.oldValue = oldValue;
        this.newValue = newValue;
        createdAt = row.updatedAt();
    }

    public UUID getActorId() { return actorId; }
    public String getOldValue() { return oldValue; }
    public String getNewValue() { return newValue; }
    public Instant getCreatedAt() { return createdAt; }
    public RuleScope getTargetScope() { return targetScope; }
    public String getTargetScopeId() { return targetScopeId; }
    public String getAction() { return action; }
}
