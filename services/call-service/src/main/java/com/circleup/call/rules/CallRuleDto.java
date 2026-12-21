package com.circleup.call.rules;

import com.circleup.common.rules.RuleScope;
import java.time.Instant;
import java.util.UUID;

/**
 * One row of the {@code rules} table, as shown to admins.
 */
public record CallRuleDto(
        UUID id,
        RuleScope scope,
        String scopeId,
        Boolean callsEnabled,
        Integer maxParticipants,
        Integer maxDurationMinutes,
        Boolean videoAllowed,
        UUID updatedBy,
        Instant updatedAt
) {

    static CallRuleDto from(CallRuleEntity entity) {
        CallRuleValues values = entity.getValues();
        return new CallRuleDto(
                entity.getId(),
                entity.getScope(),
                entity.getScopeId(),
                values.callsEnabled(),
                values.maxParticipants(),
                values.maxDurationMinutes(),
                values.videoAllowed(),
                entity.getUpdatedBy(),
                entity.getUpdatedAt()
        );
    }
}
