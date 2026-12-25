package com.circleup.chat.polls;

import java.util.List;
import java.util.UUID;

/** Request body for creating a group chat poll message. */
public record CreatePollRequest(
        String question,
        List<String> options,
        Boolean allowMultiple,
        UUID clientMessageId
) {
}
