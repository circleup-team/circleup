package com.circleup.chat.live;

import com.circleup.chat.messages.MessageDto;
import java.util.UUID;

/**
 * Something that happened in a group's chat, sent over Redis Pub/Sub to every Chat Service
 * instance and from there, as JSON, to the members who have the chat open on {@code /ws/chat}.
 *
 * @param type    {@code MESSAGE} for a new message, {@code DELETED} for one that was deleted
 * @param message the message as it is now (for {@code DELETED}: without its text)
 */
public record ChatEvent(String type, UUID groupId, MessageDto message) {

    public static final String MESSAGE = "MESSAGE";
    public static final String DELETED = "DELETED";

    public static ChatEvent message(MessageDto message) {
        return new ChatEvent(MESSAGE, message.groupId(), message);
    }

    public static ChatEvent deleted(MessageDto message) {
        return new ChatEvent(DELETED, message.groupId(), message);
    }
}
