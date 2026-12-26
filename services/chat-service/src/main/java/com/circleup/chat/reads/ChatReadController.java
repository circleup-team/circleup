package com.circleup.chat.reads;

import com.circleup.common.security.CurrentUser;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Unread counts and read positions of a group's chat.
 */
@RestController
@RequestMapping("/api/v1/groups/{groupId}/messages")
public class ChatReadController {

    private final ChatReadService readService;

    public ChatReadController(ChatReadService readService) {
        this.readService = readService;
    }

    @GetMapping("/unread")
    public UnreadCountResponse unread(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID groupId) {
        return readService.unread(user.userId(), groupId);
    }

    /** How far the other members have read, for the read ticks. 404 with FEATURE_READ_TICKS off. */
    @GetMapping("/reads")
    public ChatReadsResponse reads(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID groupId) {
        return readService.reads(user.userId(), groupId);
    }

    @PutMapping("/read")
    public UnreadCountResponse markRead(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId,
            @RequestBody MarkReadRequest request
    ) {
        return readService.markRead(user.userId(), groupId, request.messageId());
    }
}
