package com.circleup.auth.rules;

import com.circleup.common.rules.RuleScope;
import java.time.Instant;
import java.util.UUID;

/**
 * DTO representing one stored row in {@code auth_db.rules}.
 */
public record AuthRuleDto(
        UUID id,
        RuleScope scope,
        String scopeId,
        Integer minAge,
        Integer maxAge,
        Boolean registrationEnabled,
        UUID updatedBy,
        Instant updatedAt
) {

    public static AuthRuleDto from(AuthRuleEntity entity) {
        return new AuthRuleDto(
                entity.getId(),
                entity.getScope(),
                entity.getScopeId(),
                entity.getMinAge(),
                entity.getMaxAge(),
                entity.getRegistrationEnabled(),
                entity.getUpdatedBy(),
                entity.getUpdatedAt()
        );
    }
}

