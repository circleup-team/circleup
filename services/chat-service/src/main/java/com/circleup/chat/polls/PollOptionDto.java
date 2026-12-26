package com.circleup.chat.polls;

import java.util.UUID;

/** One option row in a {@link PollDto}. */
public record PollOptionDto(
        UUID id,
        String label,
        int voteCount,
        boolean votedByMe
) {
}
