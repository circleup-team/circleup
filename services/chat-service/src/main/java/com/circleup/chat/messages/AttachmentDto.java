package com.circleup.chat.messages;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.UUID;

/**
 * Attachment metadata returned on a {@code PHOTO}, {@code FILE} or {@code VOICE} message uploaded via Media Service.
 *
 * @param durationMs how long a voice message is; null for the others
 * @param viewOnce   true when a photo or video may be viewed only once per recipient; omitted otherwise
 * @param viewedByMe whether the viewing user has already opened this one-time media; omitted otherwise
 */
public record AttachmentDto(
        UUID attachmentId,
        String kind,
        String fileName,
        String contentType,
        long sizeBytes,
        String url,
        @JsonInclude(JsonInclude.Include.NON_NULL) String thumbnailUrl,
        @JsonInclude(JsonInclude.Include.NON_NULL) Integer durationMs,
        @JsonInclude(JsonInclude.Include.NON_NULL) Boolean viewOnce,
        @JsonInclude(JsonInclude.Include.NON_NULL) Boolean viewedByMe
) {

    public AttachmentDto(
            UUID attachmentId,
            String kind,
            String fileName,
            String contentType,
            long sizeBytes,
            String url,
            String thumbnailUrl,
            Integer durationMs
    ) {
        this(attachmentId, kind, fileName, contentType, sizeBytes, url, thumbnailUrl, durationMs, null, null);
    }

    static AttachmentDto from(MessageEntity entity) {
        return from(entity, false);
    }

    static AttachmentDto from(MessageEntity entity, boolean viewedByMe) {
        if (entity.isDeleted() || entity.getAttachmentId() == null) {
            return null;
        }
        String kind = switch (entity.getType()) {
            case PHOTO -> "IMAGE";
            case VOICE -> "VOICE";
            default -> "FILE";
        };
        boolean isViewOnce = entity.isAttachmentViewOnce();
        String id = entity.getAttachmentId().toString();
        String url = "/api/v1/chat-attachments/" + id;
        String thumbnailUrl = entity.getType() == MessageType.PHOTO && !isViewOnce ? url + "/thumbnail" : null;
        return new AttachmentDto(
                entity.getAttachmentId(),
                kind,
                entity.getAttachmentFileName(),
                entity.getAttachmentContentType(),
                entity.getAttachmentSizeBytes() == null ? 0L : entity.getAttachmentSizeBytes(),
                url,
                thumbnailUrl,
                entity.getAttachmentDurationMs(),
                isViewOnce ? Boolean.TRUE : null,
                isViewOnce ? Boolean.valueOf(viewedByMe) : null
        );
    }
}
