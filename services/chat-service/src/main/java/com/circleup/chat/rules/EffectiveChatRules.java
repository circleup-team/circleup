package com.circleup.chat.rules;

/**
 * The chat rules that apply to one user, after ORG, REGION and GLOBAL have been combined.
 *
 * @param chatEnabled           R-CHAT-1: members can send messages
 * @param maxMessageLength      R-CHAT-2: longest message, in characters
 * @param maxMessagesPerMinute  R-CHAT-3: messages one member can send to one group per minute
 * @param directMessagesEnabled R-CHAT-4: members can start and send 1:1 direct messages
 */
public record EffectiveChatRules(
        boolean chatEnabled,
        int maxMessageLength,
        int maxMessagesPerMinute,
        boolean directMessagesEnabled
) {

    public EffectiveChatRules(
            boolean chatEnabled,
            int maxMessageLength,
            int maxMessagesPerMinute
    ) {
        this(chatEnabled, maxMessageLength, maxMessagesPerMinute, true);
    }
}
