package com.circleup.group.friends;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.UUID;

/**
 * How the signed-in user stands with someone else, for their profile and the contacts.
 *
 * @param displayName who a personal chat is with, also when the two share no group (any more)
 * @param requestId the open request, with {@code INCOMING} and {@code OUTGOING}
 * @param blocked   one of the two blocked the other
 */
public record FriendAccessResponse(
        UUID userId,
        String displayName,
        @JsonInclude(JsonInclude.Include.NON_NULL) String avatarUrl,
        Relation relation,
        @JsonInclude(JsonInclude.Include.NON_NULL) UUID requestId,
        boolean canMessage,
        boolean canCall,
        boolean blocked
) {

    public enum Relation {
        NONE,
        INCOMING,
        OUTGOING,
        FRIEND
    }
}
