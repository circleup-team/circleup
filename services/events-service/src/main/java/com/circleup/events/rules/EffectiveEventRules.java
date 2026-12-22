package com.circleup.events.rules;

/**
 * The event rules that apply to one user, after ORG, REGION and GLOBAL have been combined.
 *
 * @param eventsEnabled             R-EVT-1: whether the user may create events
 * @param maxUpcomingEventsPerGroup R-EVT-2: how many scheduled, not yet started events a group may have
 * @param maxRemindersPerEvent      R-EVT-3: how many reminders one event may have; 0 turns them off
 */
public record EffectiveEventRules(
        boolean eventsEnabled,
        int maxUpcomingEventsPerGroup,
        int maxRemindersPerEvent
) {
}
