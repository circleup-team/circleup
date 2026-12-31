package com.circleup.chat.messages;

import com.circleup.chat.polls.PollDto;
import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * A chat message as the apps see it.
 *
 * @param senderId               null for a SYSTEM message
 * @param body                   null once the message is deleted (or an attachment without a caption);
 *                               the preview of a card
 * @param replyTo                the message this one answers; not in the JSON of a message that answers none
 * @param reactions              not in the JSON of a message without any
 * @param poll                   poll details and live counts for a POLL message; null otherwise
 * @param editedAt               when the sender last edited this message; null if unedited
 * @param forwardedFromGroupId   original group ID if forwarded; null otherwise
 * @param forwardedFromMessageId original message ID if forwarded; null otherwise
 * @param pinnedAt               when a moderator pinned this message; null if unpinned
 * @param pinnedBy               user ID who pinned this message; null if unpinned
 * @param pinnedUntil            when the pin ends by itself; null when it does not
 * @param referenceId            what a card is about, in the service that owns it; null otherwise
 * @param call                   how a CALL went; null otherwise
 * @param attachment             uploaded photo or file metadata; null on text/system/card-only or deleted messages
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
        @JsonInclude(JsonInclude.Include.NON_EMPTY) List<ReactionDto> reactions,
        @JsonInclude(JsonInclude.Include.NON_NULL) PollDto poll,
        @JsonInclude(JsonInclude.Include.NON_NULL) Instant editedAt,
        @JsonInclude(JsonInclude.Include.NON_NULL) UUID forwardedFromGroupId,
        @JsonInclude(JsonInclude.Include.NON_NULL) UUID forwardedFromMessageId,
        @JsonInclude(JsonInclude.Include.NON_NULL) Instant pinnedAt,
        @JsonInclude(JsonInclude.Include.NON_NULL) UUID pinnedBy,
        @JsonInclude(JsonInclude.Include.NON_NULL) UUID referenceId,
        @JsonInclude(JsonInclude.Include.NON_NULL) AttachmentDto attachment,
        @JsonInclude(JsonInclude.Include.NON_NULL) Instant pinnedUntil,
        @JsonInclude(JsonInclude.Include.NON_NULL) CallInfo call,
        @JsonInclude(JsonInclude.Include.NON_NULL) Integer e2eeVersion,
        @JsonInclude(JsonInclude.Include.NON_NULL) Long e2eeEpoch,
        @JsonInclude(JsonInclude.Include.NON_NULL) String e2eeCiphertext,
        @JsonInclude(JsonInclude.Include.NON_NULL) UUID e2eeSenderDeviceId
) {

    public MessageDto(
            UUID messageId,
            UUID groupId,
            UUID senderId,
            MessageType type,
            String body,
            Instant createdAt,
            boolean deleted,
            QuotedMessage replyTo,
            List<ReactionDto> reactions,
            PollDto poll,
            Instant editedAt,
            UUID forwardedFromGroupId,
            UUID forwardedFromMessageId,
            Instant pinnedAt,
            UUID pinnedBy,
            UUID referenceId,
            AttachmentDto attachment,
            Instant pinnedUntil,
            CallInfo call
    ) {
        this(messageId, groupId, senderId, type, body, createdAt, deleted,
                replyTo, reactions, poll, editedAt, forwardedFromGroupId,
                forwardedFromMessageId, pinnedAt, pinnedBy, referenceId,
                attachment, pinnedUntil, call, null, null, null, null);
    }

    /** A message that answers no other and has no reactions, poll, or attachment. */
    public MessageDto(
            UUID messageId,
            UUID groupId,
            UUID senderId,
            MessageType type,
            String body,
            Instant createdAt,
            boolean deleted
    ) {
        this(messageId, groupId, senderId, type, body, createdAt, deleted,
                null, null, null, null, null, null, null, null, null, null, null, null);
    }

    public MessageDto(
            UUID messageId,
            UUID groupId,
            UUID senderId,
            MessageType type,
            String body,
            Instant createdAt,
            boolean deleted,
            QuotedMessage replyTo,
            List<ReactionDto> reactions
    ) {
        this(messageId, groupId, senderId, type, body, createdAt, deleted,
                replyTo, reactions, null, null, null, null, null, null, null, null, null, null);
    }

    public MessageDto(
            UUID messageId,
            UUID groupId,
            UUID senderId,
            MessageType type,
            String body,
            Instant createdAt,
            boolean deleted,
            QuotedMessage replyTo,
            List<ReactionDto> reactions,
            PollDto poll
    ) {
        this(messageId, groupId, senderId, type, body, createdAt, deleted,
                replyTo, reactions, poll, null, null, null, null, null, null, null, null, null);
    }

    /** Backwards-compatible constructor without attachment metadata. */
    public MessageDto(
            UUID messageId,
            UUID groupId,
            UUID senderId,
            MessageType type,
            String body,
            Instant createdAt,
            boolean deleted,
            QuotedMessage replyTo,
            List<ReactionDto> reactions,
            PollDto poll,
            Instant editedAt,
            UUID forwardedFromGroupId,
            UUID forwardedFromMessageId,
            Instant pinnedAt,
            UUID pinnedBy,
            UUID referenceId
    ) {
        this(messageId, groupId, senderId, type, body, createdAt, deleted,
                replyTo, reactions, poll, editedAt, forwardedFromGroupId,
                forwardedFromMessageId, pinnedAt, pinnedBy, referenceId, null, null, null);
    }

    public static MessageDto from(MessageEntity entity) {
        return from(entity, null, null, null);
    }

    static MessageDto from(MessageEntity entity, QuotedMessage replyTo, List<ReactionDto> reactions) {
        return from(entity, replyTo, reactions, null);
    }

    public static MessageDto from(
            MessageEntity entity,
            QuotedMessage replyTo,
            List<ReactionDto> reactions,
            PollDto poll
    ) {
        return from(entity, replyTo, reactions, poll, false);
    }

    public static MessageDto from(
            MessageEntity entity,
            QuotedMessage replyTo,
            List<ReactionDto> reactions,
            PollDto poll,
            boolean viewOnceOpenedByMe
    ) {
        boolean deleted = entity.isDeleted();
        return new MessageDto(
                entity.getId(),
                entity.getGroupId(),
                entity.getSenderId(),
                entity.getType(),
                deleted ? null : entity.getBody(),
                entity.getCreatedAt(),
                deleted,
                deleted ? null : replyTo,
                deleted ? null : reactions,
                deleted ? null : poll,
                deleted ? null : entity.getEditedAt(),
                deleted ? null : entity.getForwardedFromGroupId(),
                deleted ? null : entity.getForwardedFromMessageId(),
                deleted ? null : entity.getPinnedAt(),
                deleted ? null : entity.getPinnedBy(),
                deleted ? null : entity.getReferenceId(),
                deleted ? null : AttachmentDto.from(entity, viewOnceOpenedByMe),
                deleted ? null : entity.getPinnedUntil(),
                deleted ? null : entity.getCall(),
                deleted ? null : entity.getE2eeVersion(),
                deleted ? null : entity.getE2eeEpoch(),
                deleted ? null : entity.getE2eeCiphertext(),
                deleted ? null : entity.getE2eeSenderDeviceId()
        );
    }
}
