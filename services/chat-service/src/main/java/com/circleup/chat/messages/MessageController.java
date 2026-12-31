package com.circleup.chat.messages;

import com.circleup.common.security.CurrentUser;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Sending, editing, pinning, forwarding, deleting, and reading chat messages.
 */
@RestController
@RequestMapping({"/api/v1/groups/{groupId}", "/api/chat/groups/{groupId}"})
public class MessageController {

    private final MessageService messageService;

    public MessageController(MessageService messageService) {
        this.messageService = messageService;
    }

    /** 201 with the new message, or 200 with the stored one when this is a retry. */
    @PostMapping("/messages")
    public ResponseEntity<MessageDto> send(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId,
            @RequestBody SendMessageRequest request
    ) {
        SendResult result = request.e2eeVersion() != null
                ? messageService.sendEncrypted(user, groupId, request)
                : request.attachment() != null
                        ? messageService.sendAttachment(
                                user, groupId, request.body(), request.clientMessageId(), request.replyToId(), request.attachment())
                        : request.replyToId() == null
                                ? messageService.send(user, groupId, request.body(), request.clientMessageId())
                                : messageService.send(user, groupId, request.body(), request.clientMessageId(), request.replyToId());
        return ResponseEntity.status(result.created() ? HttpStatus.CREATED : HttpStatus.OK).body(result.message());
    }

    @GetMapping("/messages")
    public MessageHistoryResponse history(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId,
            @RequestParam(required = false) UUID before,
            @RequestParam(required = false) Integer limit
    ) {
        return messageService.history(user.userId(), groupId, before, limit);
    }

    /** Finds messages by their text in the whole history. 404 with FEATURE_CHAT_SEARCH off. */
    @GetMapping("/messages/search")
    public MessageSearchResponse search(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId,
            @RequestParam(name = "q", required = false) String query,
            @RequestParam(required = false) UUID before,
            @RequestParam(required = false) Integer limit
    ) {
        return messageService.search(user.userId(), groupId, query, before, limit);
    }

    /** The photos, files or links of the chat, newest first. 404 with FEATURE_SHARED_MEDIA off. */
    @GetMapping("/messages/shared")
    public MessageSearchResponse shared(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId,
            @RequestParam(required = false) String kind,
            @RequestParam(required = false) UUID before,
            @RequestParam(required = false) Integer limit
    ) {
        return messageService.shared(user.userId(), groupId, kind, before, limit);
    }

    /** 200 with the edited message. Only the sender can edit a text message. */
    @PatchMapping("/messages/{messageId}")
    public MessageDto edit(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId,
            @PathVariable UUID messageId,
            @RequestBody EditMessageRequest request
    ) {
        if (request.e2eeVersion() != null) {
            return messageService.editEncrypted(
                    user, groupId, messageId, request.e2eeVersion(), request.e2eeEpoch(),
                    request.e2eeCiphertext(), request.e2eeSenderDeviceId());
        }
        return messageService.edit(user, groupId, messageId, request.body());
    }

    /**
     * 200 with the pinned message. Only group owners and admins can pin. {@code duration} is
     * {@code 24h}, {@code 7d} or {@code always}; without a body the pin stays.
     */
    @PostMapping("/messages/{messageId}/pin")
    public MessageDto pin(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId,
            @PathVariable UUID messageId,
            @RequestBody(required = false) PinMessageRequest request
    ) {
        return messageService.pin(user, groupId, messageId,
                PinDuration.of(request == null ? null : request.duration()));
    }

    /** 200 with the unpinned message. Only group owners and admins can unpin. */
    @DeleteMapping("/messages/{messageId}/pin")
    public MessageDto unpin(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId,
            @PathVariable UUID messageId
    ) {
        return messageService.unpin(user, groupId, messageId);
    }

    /** Currently pinned messages in the group, newest pinned first. */
    @GetMapping("/pinned")
    public List<MessageDto> pinned(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId
    ) {
        return messageService.pinned(user.userId(), groupId);
    }

    /** 201 with the forwarded message created in {@code targetGroupId}. */
    @PostMapping("/messages/{messageId}/forward")
    public ResponseEntity<MessageDto> forward(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId,
            @PathVariable UUID messageId,
            @RequestBody ForwardMessageRequest request
    ) {
        MessageDto forwarded = messageService.forward(user, groupId, messageId, request.targetGroupId());
        return ResponseEntity.status(HttpStatus.CREATED).body(forwarded);
    }

    /** 200 after recording that the recipient opened a one-time photo or video. */
    @PostMapping("/messages/{messageId}/view-once/open")
    public MessageService.ViewOnceOpenResponse openViewOnce(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId,
            @PathVariable UUID messageId
    ) {
        return messageService.openViewOnce(user.userId(), groupId, messageId);
    }

    /** 200 with the message, now without its text. Only the sender can delete it. */
    @DeleteMapping("/messages/{messageId}")
    public MessageDto delete(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId,
            @PathVariable UUID messageId
    ) {
        return messageService.delete(user.userId(), groupId, messageId);
    }

    public record EditMessageRequest(
            String body,
            Integer e2eeVersion,
            Long e2eeEpoch,
            String e2eeCiphertext,
            UUID e2eeSenderDeviceId
    ) {
        public EditMessageRequest(String body) {
            this(body, null, null, null, null);
        }
    }

    public record PinMessageRequest(String duration) {
    }

    public record ForwardMessageRequest(UUID targetGroupId) {
    }
}
