package com.circleup.chat.direct;

import java.time.Instant;
import java.util.UUID;

/**
 * A 1:1 personal conversation as returned by {@code /api/v1/chats/direct}.
 *
 * @param muted the user gets no notifications from it
 */
public record DirectChatDto(
        UUID conversationId,
        UUID peerUserId,
        Instant createdAt,
        boolean canSend,
        String readOnlyReason,
        boolean muted
) {

    public DirectChatDto(UUID conversationId, UUID peerUserId, Instant createdAt, boolean canSend, String readOnlyReason) {
        this(conversationId, peerUserId, createdAt, canSend, readOnlyReason, false);
    }

    DirectChatDto withMuted(boolean muted) {
        return new DirectChatDto(conversationId, peerUserId, createdAt, canSend, readOnlyReason, muted);
    }
}
