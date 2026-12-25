package com.circleup.chat.messages;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import java.util.UUID;

/**
 * A chat message as the apps see it.
 *
 * @param senderId null for a SYSTEM message
 * @param body     null once the message is deleted
 * @param replyTo  the message this one answers; not in the JSON of a message that answers none
 */
public record MessageDto(
        UUID messageId,
        UUID groupId,
        UUID senderId,
        MessageType type,
        String body,
        Instant createdAt,
        boolean deleted,
        @JsonInclude(JsonInclude.Include.NON_NULL) QuotedMessage replyTo
) {

    /** A message that answers no other. */
    public MessageDto(
            UUID messageId,
            UUID groupId,
            UUID senderId,
            MessageType type,
            String body,
            Instant createdAt,
            boolean deleted
    ) {
        this(messageId, groupId, senderId, type, body, createdAt, deleted, null);
    }

    static MessageDto from(MessageEntity entity) {
        return from(entity, null);
    }

    static MessageDto from(MessageEntity entity, QuotedMessage replyTo) {
        return new MessageDto(
                entity.getId(),
                entity.getGroupId(),
                entity.getSenderId(),
                entity.getType(),
                entity.isDeleted() ? null : entity.getBody(),
                entity.getCreatedAt(),
                entity.isDeleted(),
                entity.isDeleted() ? null : replyTo
        );
    }
}
