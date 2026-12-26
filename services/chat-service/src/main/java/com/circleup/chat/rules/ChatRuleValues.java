package com.circleup.chat.rules;

/**
 * The chat rules R-CHAT-1 to R-CHAT-3 as set at one scope. A {@code null} field is not set there
 * and takes its value from the next wider scope (ORG, then REGION, then GLOBAL).
 */
public record ChatRuleValues(
        Boolean chatEnabled,
        Integer maxMessageLength,
        Integer maxMessagesPerMinute,
        Boolean directMessagesEnabled
) {

    /** Sets nothing. Stands for a scope that has no row. */
    public static final ChatRuleValues NONE = new ChatRuleValues(null, null, null, null);

    public ChatRuleValues(
            Boolean chatEnabled,
            Integer maxMessageLength,
            Integer maxMessagesPerMinute
    ) {
        this(chatEnabled, maxMessageLength, maxMessagesPerMinute, null);
    }

    /** Returns these values, with every unset one taken from {@code wider}. */
    public ChatRuleValues orElse(ChatRuleValues wider) {
        return new ChatRuleValues(
                chatEnabled != null ? chatEnabled : wider.chatEnabled,
                maxMessageLength != null ? maxMessageLength : wider.maxMessageLength,
                maxMessagesPerMinute != null ? maxMessagesPerMinute : wider.maxMessagesPerMinute,
                directMessagesEnabled != null ? directMessagesEnabled : wider.directMessagesEnabled
        );
    }
}
