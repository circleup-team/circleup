package com.circleup.group.friends;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import java.util.UUID;

/** Someone the signed-in user is friends with. */
public record FriendResponse(
        UUID userId,
        String displayName,
        @JsonInclude(JsonInclude.Include.NON_NULL) String avatarUrl,
        Instant since
) {
}
