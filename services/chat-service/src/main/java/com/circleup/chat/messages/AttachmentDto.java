package com.circleup.chat.messages;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.UUID;

/**
 * Attachment metadata returned on a {@code PHOTO}, {@code FILE} or {@code VOICE} message uploaded via Media Service.
 *
 * @param durationMs how long a voice message is; null for the others
 */
public record AttachmentDto(
        UUID attachmentId,
        String kind,
        String fileName,
        String contentType,
        long sizeBytes,
        String url,
        @JsonInclude(JsonInclude.Include.NON_NULL) String thumbnailUrl,
        @JsonInclude(JsonInclude.Include.NON_NULL) Integer durationMs
) {

    static AttachmentDto from(MessageEntity entity) {
        if (entity.isDeleted() || entity.getAttachmentId() == null) {
            return null;
        }
        String kind = switch (entity.getType()) {
            case PHOTO -> "IMAGE";
            case VOICE -> "VOICE";
            default -> "FILE";
        };
        String id = entity.getAttachmentId().toString();
        String url = "/api/v1/chat-attachments/" + id;
        String thumbnailUrl = entity.getType() == MessageType.PHOTO ? url + "/thumbnail" : null;
        return new AttachmentDto(
                entity.getAttachmentId(),
                kind,
                entity.getAttachmentFileName(),
                entity.getAttachmentContentType(),
                entity.getAttachmentSizeBytes() == null ? 0L : entity.getAttachmentSizeBytes(),
                url,
                thumbnailUrl,
                entity.getAttachmentDurationMs()
        );
    }
}
