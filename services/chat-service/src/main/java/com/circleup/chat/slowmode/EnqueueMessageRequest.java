package com.circleup.chat.slowmode;

import com.circleup.chat.messages.AttachmentRequest;
import java.util.UUID;

/**
 * Request to append a message to the sender's slow-mode release stack (#13).
 */
public record EnqueueMessageRequest(
        String body,
        UUID replyToId,
        AttachmentRequest attachment,
        Integer e2eeVersion,
        Long e2eeEpoch,
        String e2eeCiphertext,
        UUID e2eeSenderDeviceId
) {
    public EnqueueMessageRequest(String body, UUID replyToId, AttachmentRequest attachment) {
        this(body, replyToId, attachment, null, null, null, null);
    }
}
