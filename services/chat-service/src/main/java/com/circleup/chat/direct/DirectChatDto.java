package com.circleup.chat.direct;

import java.time.Instant;
import java.util.UUID;

/** A 1:1 personal conversation as returned by {@code /api/v1/chats/direct}. */
public record DirectChatDto(
        UUID conversationId,
        UUID peerUserId,
        Instant createdAt,
        boolean canSend,
        String readOnlyReason
) {
}
