package com.circleup.chat.reads;

import java.util.UUID;

/**
 * Answer of {@code GET .../messages/unread} and {@code PUT .../messages/read}.
 *
 * @param unreadCount       messages from others (and SYSTEM messages) newer than the read position,
 *                          not counting deleted ones
 * @param lastReadMessageId null if the user has not read this chat yet
 */
public record UnreadCountResponse(UUID groupId, long unreadCount, UUID lastReadMessageId) {
}
