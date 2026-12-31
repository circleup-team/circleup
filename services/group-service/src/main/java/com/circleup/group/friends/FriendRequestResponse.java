package com.circleup.group.friends;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import java.util.UUID;

/**
 * An open friend request.
 *
 * @param userId      the other person; left out of a request the user sent to an email address or phone number,
 *                    where {@code displayName} is what they typed, whether or not somebody uses it
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record FriendRequestResponse(
        UUID id,
        FriendRequestDirection direction,
        UUID userId,
        String displayName,
        String avatarUrl,
        Instant createdAt
) {
}
