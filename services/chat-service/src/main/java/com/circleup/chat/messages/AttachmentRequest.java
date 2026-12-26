package com.circleup.chat.messages;

import java.util.UUID;

/**
 * Attachment reference passed when sending an {@code IMAGE}, {@code FILE} or {@code VOICE} message after
 * uploading the bytes to Media Service.
 *
 * @param durationMs how long a voice message is; ignored for the others
 */
public record AttachmentRequest(
        UUID attachmentId,
        String kind,
        String fileName,
        String contentType,
        Long sizeBytes,
        Integer durationMs
) {
}
