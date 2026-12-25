package com.circleup.chat.live;

import com.circleup.chat.messages.MessageDto;
import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import java.util.UUID;

/**
 * Something that happened in a group's chat, sent over Redis Pub/Sub to every Chat Service
 * instance and from there, as JSON, to the members who have the chat open on {@code /ws/chat}.
 *
 * <p>Fields an event does not use are left out of its JSON.
 *
 * @param type       {@code MESSAGE} for a new message, {@code DELETED} for one that was deleted,
 *                   {@code READ} when a member has read further, {@code TYPING} while one is writing,
 *                   {@code REACTION} when one sets or removes their emoji on a message
 * @param message    the message as it is now (for {@code DELETED}: without its text)
 * @param userId     {@code READ}: who read; {@code TYPING}: who is writing;
 *                   {@code REACTION}: whose emoji it is
 * @param lastReadAt {@code READ}: {@code createdAt} of the newest message they have read
 * @param messageId  {@code REACTION}: the message it is on
 * @param emoji      {@code REACTION}: their emoji now, in place of any other; left out when removed
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record ChatEvent(
        String type,
        UUID groupId,
        MessageDto message,
        UUID userId,
        Instant lastReadAt,
        UUID messageId,
        String emoji
) {

    public static final String MESSAGE = "MESSAGE";
    public static final String DELETED = "DELETED";
    public static final String READ = "READ";
    public static final String TYPING = "TYPING";
    public static final String REACTION = "REACTION";

    public static ChatEvent message(MessageDto message) {
        return new ChatEvent(MESSAGE, message.groupId(), message, null, null, null, null);
    }

    public static ChatEvent deleted(MessageDto message) {
        return new ChatEvent(DELETED, message.groupId(), message, null, null, null, null);
    }

    public static ChatEvent read(UUID groupId, UUID userId, Instant lastReadAt) {
        return new ChatEvent(READ, groupId, null, userId, lastReadAt, null, null);
    }

    public static ChatEvent typing(UUID groupId, UUID userId) {
        return new ChatEvent(TYPING, groupId, null, userId, null, null, null);
    }

    public static ChatEvent reaction(UUID groupId, UUID messageId, UUID userId, String emoji) {
        return new ChatEvent(REACTION, groupId, null, userId, null, messageId, emoji);
    }
}
