package com.circleup.chat.slowmode;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import java.util.UUID;

/**
 * Public view of a pending slow-mode queued message for its sender (#13).
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record SlowModeQueueDto(
        UUID queueId,
        UUID groupId,
        UUID senderId,
        String body,
        UUID replyToId,
        UUID attachmentId,
        String attachmentKind,
        String attachmentFileName,
        String attachmentContentType,
        Long attachmentSizeBytes,
        Integer attachmentDurationMs,
        Boolean attachmentViewOnce,
        Integer e2eeVersion,
        Long e2eeEpoch,
        String e2eeCiphertext,
        UUID e2eeSenderDeviceId,
        Instant scheduledReleaseAt,
        Instant createdAt,
        int position
) {
    public SlowModeQueueDto(
            UUID queueId,
            UUID groupId,
            UUID senderId,
            String body,
            UUID replyToId,
            UUID attachmentId,
            String attachmentKind,
            String attachmentFileName,
            String attachmentContentType,
            Long attachmentSizeBytes,
            Integer attachmentDurationMs,
            Instant scheduledReleaseAt,
            Instant createdAt,
            int position
    ) {
        this(
                queueId, groupId, senderId, body, replyToId, attachmentId,
                attachmentKind, attachmentFileName, attachmentContentType,
                attachmentSizeBytes, attachmentDurationMs, null,
                null, null, null, null,
                scheduledReleaseAt, createdAt, position
        );
    }

    public static SlowModeQueueDto from(SlowModeQueueEntity entity, int position) {
        return new SlowModeQueueDto(
                entity.getId(),
                entity.getGroupId(),
                entity.getSenderId(),
                entity.getBody(),
                entity.getReplyToId(),
                entity.getAttachmentId(),
                entity.getAttachmentKind(),
                entity.getAttachmentFileName(),
                entity.getAttachmentContentType(),
                entity.getAttachmentSizeBytes(),
                entity.getAttachmentDurationMs(),
                entity.isAttachmentViewOnce() ? Boolean.TRUE : null,
                entity.getE2eeVersion(),
                entity.getE2eeEpoch(),
                entity.getE2eeCiphertext(),
                entity.getE2eeSenderDeviceId(),
                entity.getScheduledReleaseAt(),
                entity.getCreatedAt(),
                position
        );
    }
}
