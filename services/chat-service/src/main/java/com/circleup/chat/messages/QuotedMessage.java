package com.circleup.chat.messages;

import java.util.UUID;

/**
 * The message that a reply answers, as shown above it.
 *
 * @param body the start of its text, at most {@value #PREVIEW_LENGTH} characters; null once deleted
 */
public record QuotedMessage(UUID messageId, UUID senderId, String body, boolean deleted) {

    static final int PREVIEW_LENGTH = 200;

    static QuotedMessage from(MessageEntity entity) {
        return new QuotedMessage(entity.getId(), entity.getSenderId(),
                entity.isDeleted() ? null : preview(entity.getBody()), entity.isDeleted());
    }

    private static String preview(String body) {
        if (body.codePointCount(0, body.length()) <= PREVIEW_LENGTH) {
            return body;
        }
        return body.substring(0, body.offsetByCodePoints(0, PREVIEW_LENGTH - 1)).stripTrailing() + "\u2026";
    }
}
