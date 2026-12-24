package com.circleup.chat.messages;

import java.time.Instant;
import java.util.UUID;

/**
 * A chat message as the apps see it.
 *
 * @param senderId null for a SYSTEM message
 * @param body     null once the message is deleted
 */
public record MessageDto(
        UUID messageId,
        UUID groupId,
        UUID senderId,
        MessageType type,
        String body,
        Instant createdAt,
        boolean deleted
) {

    static MessageDto from(MessageEntity entity) {
        return new MessageDto(
                entity.getId(),
                entity.getGroupId(),
                entity.getSenderId(),
                entity.getType(),
                entity.isDeleted() ? null : entity.getBody(),
                entity.getCreatedAt(),
                entity.isDeleted()
        );
    }
}
