package com.circleup.chat.messages;

import java.util.List;
import java.util.UUID;

/**
 * Response of {@code GET /api/v1/groups/{groupId}/messages/search}.
 *
 * @param items      newest first
 * @param hasMore    whether older matches exist
 * @param nextBefore pass as {@code before} to get them; null when there are none
 */
public record MessageSearchResponse(List<MessageDto> items, boolean hasMore, UUID nextBefore) {
}
