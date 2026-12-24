package com.circleup.chat.messages;

import java.util.List;
import java.util.UUID;

/**
 * Response of {@code GET /api/v1/groups/{groupId}/messages}.
 *
 * @param items      oldest first, so an app can append them as they are
 * @param hasMore    whether older messages exist
 * @param nextBefore pass as {@code before} to get the page of older messages; null when there is none
 */
public record MessageHistoryResponse(List<MessageDto> items, boolean hasMore, UUID nextBefore) {
}
