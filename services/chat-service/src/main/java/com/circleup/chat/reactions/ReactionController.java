package com.circleup.chat.reactions;

import com.circleup.common.security.CurrentUser;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** Your own emoji on a message. The history and the live events carry everyone's. */
@RestController
@RequestMapping("/api/v1/groups/{groupId}/messages/{messageId}/reaction")
public class ReactionController {

    private final ReactionService reactionService;

    public ReactionController(ReactionService reactionService) {
        this.reactionService = reactionService;
    }

    @PutMapping
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void react(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId,
            @PathVariable UUID messageId,
            @RequestBody ReactRequest request
    ) {
        reactionService.react(user, groupId, messageId, request.emoji());
    }

    @DeleteMapping
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void remove(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId,
            @PathVariable UUID messageId
    ) {
        reactionService.remove(user, groupId, messageId);
    }

    public record ReactRequest(String emoji) {
    }
}
