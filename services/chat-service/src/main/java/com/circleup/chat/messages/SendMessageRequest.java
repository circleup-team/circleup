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
        AttachmentRequest attachment,
        Integer e2eeVersion,
        Long e2eeEpoch,
        String e2eeCiphertext,
        UUID e2eeSenderDeviceId
) {
    /** Backwards-compatible constructor for callers without an attachment. */
    public SendMessageRequest(String body, UUID clientMessageId, UUID replyToId) {
        this(body, clientMessageId, replyToId, null, null, null, null, null);
    }

    /** Backwards-compatible constructor for plaintext attachment messages. */
    public SendMessageRequest(String body, UUID clientMessageId, UUID replyToId, AttachmentRequest attachment) {
        this(body, clientMessageId, replyToId, attachment, null, null, null, null);
    }
}
