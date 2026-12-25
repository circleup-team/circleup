package com.circleup.chat.messages;

import java.util.UUID;

/**
 * Attachment reference passed when sending an {@code IMAGE} or {@code FILE} message after
 * uploading the bytes to Media Service.
 */
public record AttachmentRequest(
        UUID attachmentId,
        String kind,
        String fileName,
        String contentType,
        Long sizeBytes
) {
}
