package com.circleup.location.rules;

import jakarta.validation.constraints.Positive;

/** Null fields inherit. A false Boolean is an explicit decision. */
public record LocationRuleValues(
        Boolean locationEnabled,
        @Positive Integer maxLiveShareDurationMinutes,
        @Positive Integer minSecondsBetweenUpdates
) {
    static final LocationRuleValues EMPTY = new LocationRuleValues(null, null, null);

    LocationRuleValues inherit(LocationRuleValues parent) {
        return new LocationRuleValues(
                locationEnabled == null ? parent.locationEnabled : locationEnabled,
                maxLiveShareDurationMinutes == null ? parent.maxLiveShareDurationMinutes : maxLiveShareDurationMinutes,
                minSecondsBetweenUpdates == null ? parent.minSecondsBetweenUpdates : minSecondsBetweenUpdates);
    }

    void validate(boolean global) {
        if (global && (locationEnabled == null || maxLiveShareDurationMinutes == null || minSecondsBetweenUpdates == null)) {
            throw new IllegalArgumentException("GLOBAL must specify all three rules");
        }
        if ((maxLiveShareDurationMinutes != null && maxLiveShareDurationMinutes < 1)
                || (minSecondsBetweenUpdates != null && minSecondsBetweenUpdates < 1)) {
            throw new IllegalArgumentException("Duration and update interval must be positive");
        }
    }
}
