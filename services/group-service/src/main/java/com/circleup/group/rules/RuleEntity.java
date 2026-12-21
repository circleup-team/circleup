package com.circleup.group.rules;

import com.circleup.common.rules.RuleScope;
import com.circleup.common.rules.RuleSet;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/**
 * JPA entity mapped to the {@code rules} table defined in {@code V1__init_group_schema.sql}.
 */
@Entity
@Table(name = "rules")
public class RuleEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @Enumerated(EnumType.STRING)
    @Column(name = "scope", nullable = false, length = 16)
    private RuleScope scope;

    @Column(name = "scope_id", length = 128)
    private String scopeId;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "rules", nullable = false, columnDefinition = "jsonb")
    private RuleSet rules;

    @Column(name = "version", nullable = false)
    private Integer version = 1;

    @Column(name = "updated_by")
    private UUID updatedBy;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected RuleEntity() {
    }

    public RuleEntity(RuleScope scope, String scopeId, RuleSet rules, Integer version, UUID updatedBy) {
        this.scope = Objects.requireNonNull(scope, "scope must not be null");
        this.scopeId = scopeId;
        this.rules = Objects.requireNonNull(rules, "rules must not be null");
        this.version = version != null ? version : 1;
        this.updatedBy = updatedBy;
    }

    @PrePersist
    void onCreate() {
        Instant now = Instant.now();
        if (createdAt == null) {
            createdAt = now;
        }
        if (updatedAt == null) {
            updatedAt = now;
        }
        if (version == null) {
            version = 1;
        }
    }

    @PreUpdate
    void onUpdate() {
        updatedAt = Instant.now();
    }

    /**
     * Applies a rule update and increments the rule version.
     *
     * @param newRules  new rule configuration
     * @param actorId   updating user identifier
     * @param timestamp update instant
     */
    public void applyUpdate(RuleSet newRules, UUID actorId, Instant timestamp) {
        this.rules = Objects.requireNonNull(newRules, "newRules must not be null");
        this.updatedBy = Objects.requireNonNull(actorId, "actorId must not be null");
        this.version = (this.version == null ? 0 : this.version) + 1;
        this.updatedAt = Objects.requireNonNull(timestamp, "timestamp must not be null");
    }

    public UUID getId() {
        return id;
    }

    public void setId(UUID id) {
        this.id = id;
    }

    public RuleScope getScope() {
        return scope;
    }

    public void setScope(RuleScope scope) {
        this.scope = scope;
    }

    public String getScopeId() {
        return scopeId;
    }

    public void setScopeId(String scopeId) {
        this.scopeId = scopeId;
    }

    public RuleSet getRules() {
        return rules;
    }

    public void setRules(RuleSet rules) {
        this.rules = rules;
    }

    public Integer getVersion() {
        return version;
    }

    public void setVersion(Integer version) {
        this.version = version;
    }

    public UUID getUpdatedBy() {
        return updatedBy;
    }

    public void setUpdatedBy(UUID updatedBy) {
        this.updatedBy = updatedBy;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public void setCreatedAt(Instant createdAt) {
        this.createdAt = createdAt;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }

    public void setUpdatedAt(Instant updatedAt) {
        this.updatedAt = updatedAt;
    }
}
