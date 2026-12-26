package com.circleup.call.rules;

import jakarta.validation.constraints.Min;

/**
 * Body of {@code PUT /api/v1/admin/call/rules/{scope}/{scopeId}}. It replaces the whole row: a rule
 * left out of a REGION or ORG update goes back to the wider scope's value.
 */
public record UpdateCallRulesRequest(
        Boolean callsEnabled,

        @Min(value = 2, message = "maxParticipants must be at least 2")
        Integer maxParticipants,

        @Min(value = 1, message = "maxDurationMinutes must be at least 1")
        Integer maxDurationMinutes,

        Boolean videoAllowed,

        Boolean directCallsEnabled
) {

    public UpdateCallRulesRequest(
            Boolean callsEnabled,
            Integer maxParticipants,
            Integer maxDurationMinutes,
            Boolean videoAllowed
    ) {
        this(callsEnabled, maxParticipants, maxDurationMinutes, videoAllowed, null);
    }

    CallRuleValues toValues() {
        return new CallRuleValues(callsEnabled, maxParticipants, maxDurationMinutes, videoAllowed, directCallsEnabled);
    }
}
