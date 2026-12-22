package com.circleup.events.rules;

import jakarta.validation.constraints.Min;

/**
 * Body of {@code PUT /api/v1/admin/events/rules/{scope}/{scopeId}}. It replaces the whole row: a
 * rule left out of a REGION or ORG update goes back to the wider scope's value.
 */
public record UpdateEventRulesRequest(
        Boolean eventsEnabled,

        @Min(value = 1, message = "maxUpcomingEventsPerGroup must be at least 1")
        Integer maxUpcomingEventsPerGroup,

        @Min(value = 0, message = "maxRemindersPerEvent must be at least 0")
        Integer maxRemindersPerEvent
) {

    EventRuleValues toValues() {
        return new EventRuleValues(eventsEnabled, maxUpcomingEventsPerGroup, maxRemindersPerEvent);
    }
}
