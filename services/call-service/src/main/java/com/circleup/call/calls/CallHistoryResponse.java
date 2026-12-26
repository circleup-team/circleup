package com.circleup.call.calls;

import java.util.List;

/**
 * One page of someone's calls, newest first.
 *
 * @param hasMore whether there are older calls; ask for them with {@code before} set to the last call's ID
 */
public record CallHistoryResponse(List<CallHistoryItemDto> items, boolean hasMore) {
}
