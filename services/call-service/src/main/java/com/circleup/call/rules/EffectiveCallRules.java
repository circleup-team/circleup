package com.circleup.call.rules;

/**
 * The call rules that apply to one user, after ORG, REGION and GLOBAL have been combined.
 *
 * @param callsEnabled       R-CALL-1
 * @param maxParticipants    R-CALL-2
 * @param maxDurationMinutes R-CALL-3
 * @param videoAllowed       R-CALL-4
 * @param directCallsEnabled R-CALL-5
 */
public record EffectiveCallRules(
        boolean callsEnabled,
        int maxParticipants,
        int maxDurationMinutes,
        boolean videoAllowed,
        boolean directCallsEnabled
) {

    public EffectiveCallRules(
            boolean callsEnabled,
            int maxParticipants,
            int maxDurationMinutes,
            boolean videoAllowed
    ) {
        this(callsEnabled, maxParticipants, maxDurationMinutes, videoAllowed, true);
    }
}
