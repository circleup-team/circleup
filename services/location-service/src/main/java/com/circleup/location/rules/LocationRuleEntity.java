package com.circleup.location.rules;

import com.circleup.common.rules.RuleScope;
import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "rules")
public class LocationRuleEntity {
    @Id @GeneratedValue(strategy = GenerationType.UUID)
    private UUID id;
    @Enumerated(EnumType.STRING)
    @Column(length = 16)
    private RuleScope scope;
    @Column(length = 128)
    private String scopeId;
    private Boolean locationEnabled;
    private Integer maxLiveShareDurationMinutes;
    private Integer minSecondsBetweenUpdates;
    private UUID updatedBy;
    private Instant updatedAt;

    protected LocationRuleEntity() {}

    LocationRuleEntity(RuleScope scope, String scopeId) {
        this.scope = scope;
        this.scopeId = scopeId;
    }

    void replace(LocationRuleValues values, UUID actor, Instant now) {
        locationEnabled = values.locationEnabled();
        maxLiveShareDurationMinutes = values.maxLiveShareDurationMinutes();
        minSecondsBetweenUpdates = values.minSecondsBetweenUpdates();
        updatedBy = actor;
        updatedAt = now;
    }

    RuleScope scope() { return scope; }

    LocationRuleValues values() {
        return new LocationRuleValues(locationEnabled, maxLiveShareDurationMinutes, minSecondsBetweenUpdates);
    }

    LocationRuleDto dto() {
        return new LocationRuleDto(id, scope, scopeId, values(), updatedBy, updatedAt);
    }
}
