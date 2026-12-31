package com.circleup.group.friends;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.UUID;

/** Someone in a group of the signed-in user who is not a friend yet. */
public record FriendSuggestionResponse(
        UUID userId,
        String displayName,
        @JsonInclude(JsonInclude.Include.NON_NULL) String avatarUrl,
        int sharedGroupCount,
        String sharedGroupName
) {
}
