package com.circleup.chat.polls;

import java.util.List;
import java.util.UUID;

/** Poll details and live vote counts attached to a {@code POLL} chat message. */
public record PollDto(
        UUID messageId,
        String question,
        boolean allowMultiple,
        boolean closed,
        List<PollOptionDto> options,
        int totalVotes
) {

    /** Returns a copy suitable for cross-user WebSocket broadcast without a specific caller's vote highlight. */
    public PollDto forBroadcast() {
        List<PollOptionDto> neutralOptions = options.stream()
                .map(option -> new PollOptionDto(option.id(), option.label(), option.voteCount(), false))
                .toList();
        return new PollDto(messageId, question, allowMultiple, closed, neutralOptions, totalVotes);
    }
}
