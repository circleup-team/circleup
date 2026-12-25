package com.circleup.chat.messages;

import java.util.UUID;

/**
 * Body of {@code POST /api/v1/groups/{groupId}/messages}.
 *
 * @param body            the text (or optional caption when {@code attachment} is set)
 * @param clientMessageId optional ID chosen by the app. Sending again with the same ID returns the
 *                        message already stored instead of storing it twice.
 * @param replyToId       optional: the message of this group that this one answers
 * @param attachment      optional photo or file uploaded to Media Service
 */
public record SendMessageRequest(
        String body,
        UUID clientMessageId,
        UUID replyToId,
        AttachmentRequest attachment
) {
    /** Backwards-compatible constructor for callers without an attachment. */
    public SendMessageRequest(String body, UUID clientMessageId, UUID replyToId) {
        this(body, clientMessageId, replyToId, null);
    }
}
