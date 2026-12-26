package com.circleup.call.calls;

import java.time.Instant;
import java.util.UUID;

/**
 * Someone who is not in the call now but was rung, declined or was in it. What happened last is
 * the latest of the times; ringing someone again takes back their decline.
 *
 * @param rungAt     when they were last rung; null if they never were
 * @param declinedAt null unless they turned down the last ring
 * @param leftAt     when they last left the call; null if they never were in it
 */
public record AwayMemberDto(UUID userId, Instant rungAt, Instant declinedAt, Instant leftAt) {

    /** Whether they were rung after {@code time} and have neither declined nor joined since. */
    boolean stillRingingAfter(Instant time) {
        return rungAt != null && rungAt.isAfter(time) && declinedAt == null
                && (leftAt == null || leftAt.isBefore(rungAt));
    }
}
