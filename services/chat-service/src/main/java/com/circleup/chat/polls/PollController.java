package com.circleup.chat.polls;

import com.circleup.chat.messages.MessageDto;
import com.circleup.chat.messages.SendResult;
import com.circleup.common.security.CurrentUser;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * REST endpoints for creating group polls and casting/removing live votes.
 */
@RestController
@RequestMapping({"/api/v1/groups/{groupId}/polls", "/api/chat/groups/{groupId}/polls"})
public class PollController {

    private final PollService pollService;

    public PollController(PollService pollService) {
        this.pollService = pollService;
    }

    @PostMapping
    public ResponseEntity<MessageDto> create(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId,
            @RequestBody CreatePollRequest request
    ) {
        SendResult result = pollService.create(user, groupId, request);
        return ResponseEntity.status(result.created() ? HttpStatus.CREATED : HttpStatus.OK).body(result.message());
    }

    @PostMapping("/{messageId}/vote")
    public PollDto vote(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId,
            @PathVariable UUID messageId,
            @RequestBody VotePollRequest request
    ) {
        return pollService.vote(user, groupId, messageId, request);
    }

    @DeleteMapping("/{messageId}/vote")
    public PollDto removeVote(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId,
            @PathVariable UUID messageId
    ) {
        return pollService.removeVote(user, groupId, messageId);
    }
}
