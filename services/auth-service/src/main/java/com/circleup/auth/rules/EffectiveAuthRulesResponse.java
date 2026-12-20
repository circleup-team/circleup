package com.circleup.auth.rules;

/**
 * Effective Auth rules resolved using {@code ORG -> REGION -> GLOBAL} precedence.
 */
public record EffectiveAuthRulesResponse(
        int minAge,
        int maxAge,
        boolean registrationEnabled,
        String orgId,
        String region
) {
}

