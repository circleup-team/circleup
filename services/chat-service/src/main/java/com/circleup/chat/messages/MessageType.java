package com.circleup.chat.messages;

/**
 * What kind of message a row of {@code messages} holds.
 */
public enum MessageType {
    /** Written by a member. */
    TEXT(false),
    PHOTO(true),
    VOICE(true),
    FILE(true),
    /** A poll or checklist created by a member. */
    POLL(false),
    EXPENSE(true),
    EVENT(true),
    LOCATION(true),
    PAYMENT(true),
    /** A call between two people; posted by Call Service when it is over. The caller is the sender. */
    CALL(false),
    /** Written by CircleUp itself, e.g. "Asha started a call" (D-20). Has no sender. */
    SYSTEM(false);

    private final boolean card;

    MessageType(boolean card) {
        this.card = card;
    }

    /**
     * Whether it is about something another service owns: it has a {@code reference_id}, its body is
     * a preview, and it is posted with {@code PostCardMessage}.
     */
    public boolean isCard() {
        return card;
    }

    /** Sent by a member as a message, so it counts towards R-CHAT-3 like a text does. */
    public boolean isAttachment() {
        return this == PHOTO || this == VOICE || this == FILE;
    }
}
