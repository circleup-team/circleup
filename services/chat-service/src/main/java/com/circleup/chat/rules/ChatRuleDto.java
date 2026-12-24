package com.circleup.chat.rules;

import com.circleup.common.rules.RuleScope;
import java.time.Instant;
import java.util.UUID;

/**
 * One row of the {@code rules} table, as shown to admins.
 */
public record ChatRuleDto(
        UUID id,
        RuleScope scope,
        String scopeId,
        Boolean chatEnabled,
        Integer maxMessageLength,
        Integer maxMessagesPerMinute,
        UUID updatedBy,
        Instant updatedAt
) {

    static ChatRuleDto from(ChatRuleEntity entity) {
        ChatRuleValues values = entity.getValues();
        return new ChatRuleDto(
                entity.getId(),
                entity.getScope(),
                entity.getScopeId(),
                values.chatEnabled(),
                values.maxMessageLength(),
                values.maxMessagesPerMinute(),
                entity.getUpdatedBy(),
                entity.getUpdatedAt()
        );
    }
}
