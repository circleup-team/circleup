package com.circleup.chat.messages;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * A chat message as the apps see it.
 *
 * @param senderId  null for a SYSTEM message
 * @param body      null once the message is deleted
 * @param replyTo   the message this one answers; not in the JSON of a message that answers none
 * @param reactions not in the JSON of a message without any
 */
public record MessageDto(
        UUID messageId,
        UUID groupId,
        UUID senderId,
        MessageType type,
        String body,
        Instant createdAt,
        boolean deleted,
        @JsonInclude(JsonInclude.Include.NON_NULL) QuotedMessage replyTo,
        @JsonInclude(JsonInclude.Include.NON_EMPTY) List<ReactionDto> reactions
) {

    /** A message that answers no other and has no reactions. */
    public MessageDto(
            UUID messageId,
            UUID groupId,
            UUID senderId,
            MessageType type,
            String body,
            Instant createdAt,
            boolean deleted
    ) {
        this(messageId, groupId, senderId, type, body, createdAt, deleted, null, null);
    }

    static MessageDto from(MessageEntity entity) {
        return from(entity, null, null);
    }

    static MessageDto from(MessageEntity entity, QuotedMessage replyTo, List<ReactionDto> reactions) {
        return new MessageDto(
                entity.getId(),
                entity.getGroupId(),
                entity.getSenderId(),
                entity.getType(),
                entity.isDeleted() ? null : entity.getBody(),
                entity.getCreatedAt(),
                entity.isDeleted(),
                entity.isDeleted() ? null : replyTo,
                entity.isDeleted() ? null : reactions
        );
    }
}
