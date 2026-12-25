package com.circleup.chat.messages;

import com.circleup.common.security.CurrentUser;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Sending messages to a group, deleting your own and reading the history.
 */
@RestController
@RequestMapping("/api/v1/groups/{groupId}/messages")
public class MessageController {

    private final MessageService messageService;

    public MessageController(MessageService messageService) {
        this.messageService = messageService;
    }

    /** 201 with the new message, or 200 with the stored one when this is a retry. */
    @PostMapping
    public ResponseEntity<MessageDto> send(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId,
            @RequestBody SendMessageRequest request
    ) {
        SendResult result = request.attachment() != null
                ? messageService.sendAttachment(
                        user, groupId, request.body(), request.clientMessageId(), request.replyToId(), request.attachment())
                : request.replyToId() == null
                        ? messageService.send(user, groupId, request.body(), request.clientMessageId())
                        : messageService.send(user, groupId, request.body(), request.clientMessageId(), request.replyToId());
        return ResponseEntity.status(result.created() ? HttpStatus.CREATED : HttpStatus.OK).body(result.message());
    }

    @GetMapping
    public MessageHistoryResponse history(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId,
            @RequestParam(required = false) UUID before,
            @RequestParam(required = false) Integer limit
    ) {
        return messageService.history(user.userId(), groupId, before, limit);
    }

    /** Finds messages by their text in the whole history. 404 with FEATURE_CHAT_SEARCH off. */
    @GetMapping("/search")
    public MessageSearchResponse search(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId,
            @RequestParam(name = "q", required = false) String query,
            @RequestParam(required = false) UUID before,
            @RequestParam(required = false) Integer limit
    ) {
        return messageService.search(user.userId(), groupId, query, before, limit);
    }

    /** 200 with the message, now without its text. Only the sender can delete it. */
    @DeleteMapping("/{messageId}")
    public MessageDto delete(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId,
            @PathVariable UUID messageId
    ) {
        return messageService.delete(user.userId(), groupId, messageId);
    }
}
