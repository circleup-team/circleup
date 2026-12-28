package com.circleup.chat.slowmode;

import com.circleup.common.security.CurrentUser;
import java.util.List;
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
import org.springframework.web.bind.annotation.RestController;

/**
 * REST endpoints for querying live chat capabilities/mute/cooldown state and stacking queued
 * messages under slow mode (#1, #7, #10, #13).
 */
@RestController
@RequestMapping({"/api/v1/groups/{groupId}", "/api/chat/groups/{groupId}"})
public class SlowModeController {

    private final SlowModeQueueService slowModeQueueService;

    public SlowModeController(SlowModeQueueService slowModeQueueService) {
        this.slowModeQueueService = slowModeQueueService;
    }

    @GetMapping("/access")
    public ChatAccessResponse access(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId
    ) {
        return slowModeQueueService.getAccess(user, groupId);
    }

    @GetMapping("/queued-messages")
    public List<SlowModeQueueDto> listQueued(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId
    ) {
        return slowModeQueueService.listQueued(user.userId(), groupId);
    }

    @PostMapping("/queued-messages")
    public ResponseEntity<SlowModeQueueDto> enqueue(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId,
            @RequestBody EnqueueMessageRequest request
    ) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(slowModeQueueService.enqueue(user, groupId, request));
    }

    @DeleteMapping("/queued-messages/{queueId}")
    public List<SlowModeQueueDto> cancel(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId,
            @PathVariable UUID queueId
    ) {
        return slowModeQueueService.cancel(user.userId(), groupId, queueId);
    }
}
