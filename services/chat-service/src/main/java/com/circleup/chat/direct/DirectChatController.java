package com.circleup.chat.direct;

import com.circleup.common.security.CurrentUser;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import java.util.List;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * REST endpoints for 1:1 direct conversations. APISIX routes {@code /api/v1/chats/**} here.
 */
@RestController
@RequestMapping("/api/v1/chats/direct")
public class DirectChatController {

    private final DirectChatService directChatService;

    public DirectChatController(DirectChatService directChatService) {
        this.directChatService = directChatService;
    }

    @PostMapping
    public DirectChatDto openOrCreate(
            @AuthenticationPrincipal CurrentUser caller,
            @Valid @RequestBody StartDirectChatRequest request
    ) {
        return directChatService.openOrCreate(caller, request.targetUserId());
    }

    @GetMapping
    public List<DirectChatDto> list(@AuthenticationPrincipal CurrentUser caller) {
        return directChatService.listForUser(caller);
    }

    @GetMapping("/{conversationId}")
    public DirectChatDto get(
            @AuthenticationPrincipal CurrentUser caller,
            @PathVariable UUID conversationId
    ) {
        return directChatService.getForUser(caller, conversationId);
    }

    /** Notifications from this conversation off or on, for the caller. 404 with FEATURE_DIRECT_CHAT_MUTE off. */
    @PutMapping("/{conversationId}/mute")
    public DirectChatDto mute(
            @AuthenticationPrincipal CurrentUser caller,
            @PathVariable UUID conversationId,
            @Valid @RequestBody MuteDirectChatRequest request
    ) {
        return directChatService.setMuted(caller, conversationId, request.muted());
    }

    public record MuteDirectChatRequest(@NotNull Boolean muted) {
    }
}
