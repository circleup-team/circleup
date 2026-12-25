package com.circleup.chat.messages;

import java.util.List;
import java.util.UUID;

/** One emoji on a message and who chose it, the first one first. */
public record ReactionDto(String emoji, List<UUID> userIds) {
}
