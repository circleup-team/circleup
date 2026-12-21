package com.circleup.group.rules;

import com.circleup.common.rules.RuleScope;
import com.circleup.common.rules.RuleSet;
import java.time.Instant;
import java.util.UUID;

/**
 * API response representation of a stored scope rule entry.
 */
public record RuleResponse(
        UUID id,
        RuleScope scope,
        String scopeId,
        RuleSet rules,
        Integer version,
        UUID updatedBy,
        Instant createdAt,
        Instant updatedAt
) {

    public static RuleResponse from(RuleEntity entity) {
        return new RuleResponse(
                entity.getId(),
                entity.getScope(),
                entity.getScopeId(),
                entity.getRules(),
                entity.getVersion(),
                entity.getUpdatedBy(),
                entity.getCreatedAt(),
                entity.getUpdatedAt()
        );
    }
}
