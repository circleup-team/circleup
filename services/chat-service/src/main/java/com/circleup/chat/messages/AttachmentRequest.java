package com.circleup.chat.messages;

import java.util.UUID;

/**
 * Attachment reference passed when sending an {@code IMAGE}, {@code FILE} or {@code VOICE} message after
 * uploading the bytes to Media Service.
 *
 * @param durationMs how long a voice message is; ignored for the others
 * @param viewOnce   true when a photo or video may be opened only once per recipient
 */
public record AttachmentRequest(
        UUID attachmentId,
        String kind,
        String fileName,
        String contentType,
        Long sizeBytes,
        Integer durationMs,
        Boolean viewOnce
) {
    /** Backwards-compatible constructor for non-view-once attachments. */
    public AttachmentRequest(
            UUID attachmentId,
            String kind,
            String fileName,
            String contentType,
            Long sizeBytes,
            Integer durationMs
    ) {
        this(attachmentId, kind, fileName, contentType, sizeBytes, durationMs, null);
    }
}
