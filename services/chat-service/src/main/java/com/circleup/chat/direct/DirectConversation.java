package com.circleup.chat.direct;

import java.time.Instant;
import java.util.UUID;

/** A 1:1 direct conversation row normalized for a specific viewer. */
public record DirectConversation(
        UUID conversationId,
        UUID peerUserId,
        Instant createdAt
) {
}
