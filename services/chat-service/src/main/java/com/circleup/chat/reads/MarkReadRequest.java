package com.circleup.chat.reads;

import java.util.UUID;

/**
 * Body of {@code PUT /api/v1/groups/{groupId}/messages/read}.
 *
 * @param messageId the newest message the user has seen; everything up to it counts as read
 */
public record MarkReadRequest(UUID messageId) {
}
