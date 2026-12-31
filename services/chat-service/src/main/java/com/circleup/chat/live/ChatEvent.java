package com.circleup.chat.live;

import com.circleup.chat.messages.MessageDto;
import com.circleup.chat.messages.MessageType;
import com.circleup.chat.polls.PollDto;
import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * Something that happened in a group's chat, sent over Redis Pub/Sub to every Chat Service
 * instance and from there, as JSON, to the members who have the chat open on {@code /ws/chat}.
 *
 * <p>Fields an event does not use are left out of its JSON.
 *
 * @param type              {@code MESSAGE}, {@code DELETED}, {@code READ}, {@code TYPING},
 *                          {@code REACTION}, {@code POLL_UPDATED}, or {@code CARDS_CHANGED}
 * @param message           the message as it is now (for {@code DELETED}: without its text)
 * @param userId            the acting member for {@code READ}, {@code TYPING}, {@code REACTION}, or {@code POLL_UPDATED}
 * @param lastReadAt        {@code READ}: {@code createdAt} of the newest message they have read
 * @param messageId         {@code REACTION} / {@code POLL_UPDATED}: the target message
 * @param emoji             {@code REACTION}: their emoji now, in place of any other; left out when removed
 * @param poll              {@code POLL_UPDATED}: updated poll options and vote counts
 * @param selectedOptionIds {@code POLL_UPDATED}: the acting member's currently selected option IDs
 * @param cardType          {@code CARDS_CHANGED}: the cards of this type have new data in their own service
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record ChatEvent(
        String type,
        UUID groupId,
        MessageDto message,
        UUID userId,
        Instant lastReadAt,
        UUID messageId,
        String emoji,
        PollDto poll,
        List<UUID> selectedOptionIds,
        MessageType cardType,
        String activity,
        Boolean active,
        Long e2eeEpoch,
        Long e2eeSeq,
        UUID targetDeviceId
) {

    public static final String MESSAGE = "MESSAGE";
    public static final String DELETED = "DELETED";
    public static final String MESSAGE_EDITED = "MESSAGE_EDITED";
    public static final String MESSAGE_PINNED = "MESSAGE_PINNED";
    public static final String MESSAGE_UNPINNED = "MESSAGE_UNPINNED";
    public static final String READ = "READ";
    public static final String TYPING = "TYPING";
    public static final String REACTION = "REACTION";
    public static final String POLL_UPDATED = "POLL_UPDATED";
    public static final String CARDS_CHANGED = "CARDS_CHANGED";
    public static final String QUEUE_UPDATED = "QUEUE_UPDATED";
    public static final String VIEW_ONCE_OPENED = "VIEW_ONCE_OPENED";
    public static final String E2EE_COMMIT = "E2EE_COMMIT";
    public static final String E2EE_WELCOME = "E2EE_WELCOME";

    public ChatEvent(
            String type,
            UUID groupId,
            MessageDto message,
            UUID userId,
            Instant lastReadAt,
            UUID messageId,
            String emoji,
            PollDto poll,
            List<UUID> selectedOptionIds,
            MessageType cardType,
            String activity,
            Boolean active
    ) {
        this(type, groupId, message, userId, lastReadAt, messageId, emoji, poll, selectedOptionIds, cardType,
                activity, active, null, null, null);
    }

    public ChatEvent(
            String type,
            UUID groupId,
            MessageDto message,
            UUID userId,
            Instant lastReadAt,
            UUID messageId,
            String emoji,
            PollDto poll,
            List<UUID> selectedOptionIds,
            MessageType cardType
    ) {
        this(type, groupId, message, userId, lastReadAt, messageId, emoji, poll, selectedOptionIds, cardType, null, null);
    }

    public ChatEvent(
            String type,
            UUID groupId,
            MessageDto message,
            UUID userId,
            Instant lastReadAt,
            UUID messageId,
            String emoji,
            PollDto poll,
            List<UUID> selectedOptionIds
    ) {
        this(type, groupId, message, userId, lastReadAt, messageId, emoji, poll, selectedOptionIds, null, null, null);
    }

    public ChatEvent(
            String type,
            UUID groupId,
            MessageDto message,
            UUID userId,
            Instant lastReadAt,
            UUID messageId,
            String emoji
    ) {
        this(type, groupId, message, userId, lastReadAt, messageId, emoji, null, null);
    }

    public static ChatEvent message(MessageDto message) {
        return new ChatEvent(MESSAGE, message.groupId(), message, null, null, null, null, null, null);
    }

    public static ChatEvent deleted(MessageDto message) {
        return new ChatEvent(DELETED, message.groupId(), message, null, null, null, null, null, null);
    }

    public static ChatEvent messageEdited(MessageDto message) {
        return new ChatEvent(MESSAGE_EDITED, message.groupId(), message, message.senderId(),
                null, message.messageId(), null, null, null);
    }

    public static ChatEvent messagePinned(MessageDto message, UUID actorId) {
        return new ChatEvent(MESSAGE_PINNED, message.groupId(), message, actorId,
                null, message.messageId(), null, null, null);
    }

    public static ChatEvent messageUnpinned(UUID groupId, UUID messageId, UUID actorId, MessageDto message) {
        return new ChatEvent(MESSAGE_UNPINNED, groupId, message, actorId,
                null, messageId, null, null, null);
    }

    public static ChatEvent read(UUID groupId, UUID userId, Instant lastReadAt) {
        return new ChatEvent(READ, groupId, null, userId, lastReadAt, null, null, null, null);
    }

    public static ChatEvent typing(UUID groupId, UUID userId) {
        return typing(groupId, userId, null, null);
    }

    public static ChatEvent typing(UUID groupId, UUID userId, String activity, Boolean active) {
        String normalizedActivity = "recording".equalsIgnoreCase(activity) ? "recording" : null;
        Boolean normalizedActive = Boolean.FALSE.equals(active) ? Boolean.FALSE : null;
        return new ChatEvent(
                TYPING, groupId, null, userId, null, null, null, null, null, null,
                normalizedActivity, normalizedActive
        );
    }

    public static ChatEvent reaction(UUID groupId, UUID messageId, UUID userId, String emoji) {
        return new ChatEvent(REACTION, groupId, null, userId, null, messageId, emoji, null, null);
    }

    public static ChatEvent cardsChanged(UUID groupId, MessageType cardType) {
        return new ChatEvent(CARDS_CHANGED, groupId, null, null, null, null, null, null, null, cardType);
    }

    public static ChatEvent pollUpdated(
            UUID groupId,
            UUID messageId,
            UUID userId,
            PollDto poll,
            List<UUID> selectedOptionIds
    ) {
        return new ChatEvent(POLL_UPDATED, groupId, null, userId, null, messageId, null, poll, selectedOptionIds);
    }

    public static ChatEvent queueUpdated(UUID groupId, UUID userId) {
        return new ChatEvent(QUEUE_UPDATED, groupId, null, userId, null, null, null, null, null, null, null, null);
    }

    public static ChatEvent viewOnceOpened(UUID groupId, UUID messageId, UUID userId, Instant openedAt) {
        return new ChatEvent(VIEW_ONCE_OPENED, groupId, null, userId, openedAt, messageId, null, null, null, null, null, null);
    }

    public static ChatEvent e2eeEvent(
            String type,
            UUID groupId,
            UUID actorId,
            long epoch,
            long seq,
            UUID targetDeviceId
    ) {
        return new ChatEvent(
                type, groupId, null, actorId, null, null, null, null, null, null,
                null, null, epoch, seq, targetDeviceId
        );
    }
}
