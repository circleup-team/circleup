package com.circleup.chat.messages;

/**
 * What kind of message a row of {@code messages} holds.
 */
public enum MessageType {
    /** Written by a member. */
    TEXT,
    /** Written by CircleUp itself, e.g. "Asha started a call" (D-20). Has no sender. */
    SYSTEM,
    /** A poll or checklist created by a member. */
    POLL
}
