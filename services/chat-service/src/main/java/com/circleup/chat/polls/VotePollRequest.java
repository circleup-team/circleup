package com.circleup.chat.polls;

import java.util.List;
import java.util.UUID;

/** Request body for voting or toggling choices on a poll message. */
public record VotePollRequest(
        UUID optionId,
        List<UUID> optionIds
) {
}
