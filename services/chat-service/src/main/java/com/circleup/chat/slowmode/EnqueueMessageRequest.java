package com.circleup.chat.slowmode;

import com.circleup.chat.messages.AttachmentRequest;
import java.util.UUID;

/**
 * Request to append a message to the sender's slow-mode release stack (#13).
 */
public record EnqueueMessageRequest(
        String body,
        UUID replyToId,
        AttachmentRequest attachment
) {
}
