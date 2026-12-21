package com.circleup.group.rules;

import com.circleup.common.rules.RuleScope;
import com.circleup.common.rules.RuleSet;
import jakarta.validation.constraints.NotNull;
import java.util.UUID;

/**
 * Request payload for {@code PUT /api/admin/rules}.
 */
public record UpdateRulesRequest(
        @NotNull(message = "scope is required")
        RuleScope scope,
        String scopeId,
        @NotNull(message = "rules is required")
        RuleSet rules,
        UUID actorId
) {
}
