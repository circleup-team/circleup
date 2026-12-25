package com.circleup.chat.reads;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * Answer of {@code GET /api/v1/groups/{groupId}/messages/reads}: how far every other current member
 * has read.
 */
public record ChatReadsResponse(UUID groupId, List<MemberRead> members) {

    /**
     * @param lastReadAt {@code createdAt} of the newest message they have read; null if they have not
     *                   read this chat yet
     */
    public record MemberRead(UUID userId, Instant lastReadAt) {
    }
}
