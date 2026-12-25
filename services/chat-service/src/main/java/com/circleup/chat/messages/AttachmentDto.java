package com.circleup.chat.messages;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.UUID;

/**
 * Attachment metadata returned on a {@code PHOTO} or {@code FILE} message uploaded via Media Service.
 */
public record AttachmentDto(
        UUID attachmentId,
        String kind,
        String fileName,
        String contentType,
        long sizeBytes,
        String url,
        @JsonInclude(JsonInclude.Include.NON_NULL) String thumbnailUrl
) {

    static AttachmentDto from(MessageEntity entity) {
        if (entity.isDeleted() || entity.getAttachmentId() == null) {
            return null;
        }
        String kind = entity.getType() == MessageType.PHOTO ? "IMAGE" : "FILE";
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
                thumbnailUrl
        );
    }
}
