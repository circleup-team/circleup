package com.circleup.events.rules;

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
 * Row of the {@code rules} table in {@code events_db}: the event rules set for one scope.
 */
@Entity
@Table(name = "rules")
public class EventRuleEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @Enumerated(EnumType.STRING)
    @Column(name = "scope", nullable = false, updatable = false, length = 16)
    private RuleScope scope;

    @Column(name = "scope_id", nullable = false, updatable = false, length = 128)
    private String scopeId;

    @Column(name = "events_enabled")
    private Boolean eventsEnabled;

    @Column(name = "max_upcoming_events_per_group")
    private Integer maxUpcomingEventsPerGroup;

    @Column(name = "max_reminders_per_event")
    private Integer maxRemindersPerEvent;

    @Column(name = "updated_by")
    private UUID updatedBy;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected EventRuleEntity() {
        // For JPA.
    }

    public EventRuleEntity(RuleScope scope, String scopeId) {
        this.scope = scope;
        this.scopeId = scopeId;
    }

    public void update(EventRuleValues values, UUID actorId, Instant now) {
        eventsEnabled = values.eventsEnabled();
        maxUpcomingEventsPerGroup = values.maxUpcomingEventsPerGroup();
        maxRemindersPerEvent = values.maxRemindersPerEvent();
        updatedBy = actorId;
        updatedAt = now;
    }

    public EventRuleValues getValues() {
        return new EventRuleValues(eventsEnabled, maxUpcomingEventsPerGroup, maxRemindersPerEvent);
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
