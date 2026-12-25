package com.circleup.chat.messages;

/**
 * What kind of message a row of {@code messages} holds.
 */
public enum MessageType {
    /** Written by a member. */
    TEXT,
    /** Written by CircleUp itself, e.g. "Asha started a call" (D-20). Has no sender. */
    SYSTEM,
    /** A photo sent in the chat, with optional caption. */
    IMAGE,
    /** A file sent in the chat, with optional caption. */
    FILE
}
