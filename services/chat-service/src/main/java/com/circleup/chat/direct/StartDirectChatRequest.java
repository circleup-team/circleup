package com.circleup.chat.direct;

import jakarta.validation.constraints.NotNull;
import java.util.UUID;

/** Body of {@code POST /api/v1/chats/direct}. */
public record StartDirectChatRequest(
        @NotNull(message = "targetUserId is required") UUID targetUserId
) {
}
