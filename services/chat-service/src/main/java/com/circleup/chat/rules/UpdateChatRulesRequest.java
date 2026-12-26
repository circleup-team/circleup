package com.circleup.chat.rules;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;

/**
 * Body of {@code PUT /api/v1/admin/chat/rules/{scope}/{scopeId}}. It replaces the whole row: a rule
 * left out of a REGION or ORG update goes back to the wider scope's value.
 */
public record UpdateChatRulesRequest(
        Boolean chatEnabled,

        @Min(value = 1, message = "maxMessageLength must be at least 1")
        @Max(value = 4000, message = "maxMessageLength must be at most 4000")
        Integer maxMessageLength,

        @Min(value = 1, message = "maxMessagesPerMinute must be at least 1")
        @Max(value = 600, message = "maxMessagesPerMinute must be at most 600")
        Integer maxMessagesPerMinute,

        Boolean directMessagesEnabled
) {

    public UpdateChatRulesRequest(
            Boolean chatEnabled,
            Integer maxMessageLength,
            Integer maxMessagesPerMinute
    ) {
        this(chatEnabled, maxMessageLength, maxMessagesPerMinute, null);
    }

    ChatRuleValues toValues() {
        return new ChatRuleValues(chatEnabled, maxMessageLength, maxMessagesPerMinute, directMessagesEnabled);
    }
}
