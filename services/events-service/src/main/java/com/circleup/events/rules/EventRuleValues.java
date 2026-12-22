package com.circleup.events.rules;

/**
 * The event rules R-EVT-1 to R-EVT-3 as set at one scope. A {@code null} field is not set there
 * and takes its value from the next wider scope (ORG, then REGION, then GLOBAL).
 */
public record EventRuleValues(
        Boolean eventsEnabled,
        Integer maxUpcomingEventsPerGroup,
        Integer maxRemindersPerEvent
) {

    /** Sets nothing. Stands for a scope that has no row. */
    public static final EventRuleValues NONE = new EventRuleValues(null, null, null);

    /** Returns these values, with every unset one taken from {@code wider}. */
    public EventRuleValues orElse(EventRuleValues wider) {
        return new EventRuleValues(
                eventsEnabled != null ? eventsEnabled : wider.eventsEnabled,
                maxUpcomingEventsPerGroup != null ? maxUpcomingEventsPerGroup : wider.maxUpcomingEventsPerGroup,
                maxRemindersPerEvent != null ? maxRemindersPerEvent : wider.maxRemindersPerEvent
        );
    }
}
