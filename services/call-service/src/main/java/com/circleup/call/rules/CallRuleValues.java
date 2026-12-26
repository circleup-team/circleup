package com.circleup.call.rules;

/**
 * The call rules R-CALL-1 to R-CALL-5 as set at one scope. A {@code null} field is not set there
 * and takes its value from the next wider scope (ORG, then REGION, then GLOBAL).
 */
public record CallRuleValues(
        Boolean callsEnabled,
        Integer maxParticipants,
        Integer maxDurationMinutes,
        Boolean videoAllowed,
        Boolean directCallsEnabled
) {

    public CallRuleValues(
            Boolean callsEnabled,
            Integer maxParticipants,
            Integer maxDurationMinutes,
            Boolean videoAllowed
    ) {
        this(callsEnabled, maxParticipants, maxDurationMinutes, videoAllowed, null);
    }

    /** Sets nothing. Stands for a scope that has no row. */
    public static final CallRuleValues NONE = new CallRuleValues(null, null, null, null, null);

    /** Returns these values, with every unset one taken from {@code wider}. */
    public CallRuleValues orElse(CallRuleValues wider) {
        return new CallRuleValues(
                callsEnabled != null ? callsEnabled : wider.callsEnabled,
                maxParticipants != null ? maxParticipants : wider.maxParticipants,
                maxDurationMinutes != null ? maxDurationMinutes : wider.maxDurationMinutes,
                videoAllowed != null ? videoAllowed : wider.videoAllowed,
                directCallsEnabled != null ? directCallsEnabled : wider.directCallsEnabled
        );
    }
}
