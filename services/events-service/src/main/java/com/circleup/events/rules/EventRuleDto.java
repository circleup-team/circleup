package com.circleup.events.rules;

import com.circleup.common.rules.RuleScope;
import java.time.Instant;
import java.util.UUID;

/**
 * One row of the {@code rules} table, as shown to admins.
 */
public record EventRuleDto(
        UUID id,
        RuleScope scope,
        String scopeId,
        Boolean eventsEnabled,
        Integer maxUpcomingEventsPerGroup,
        Integer maxRemindersPerEvent,
        UUID updatedBy,
        Instant updatedAt
) {

    static EventRuleDto from(EventRuleEntity entity) {
        EventRuleValues values = entity.getValues();
        return new EventRuleDto(
                entity.getId(),
                entity.getScope(),
                entity.getScopeId(),
                values.eventsEnabled(),
                values.maxUpcomingEventsPerGroup(),
                values.maxRemindersPerEvent(),
                entity.getUpdatedBy(),
                entity.getUpdatedAt()
        );
    }
}
