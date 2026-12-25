package com.circleup.call.calls;

import com.circleup.common.security.CurrentUser;
import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * 1:1 personal calls. APISIX routes {@code /api/v1/calls/**} here.
 */
@RestController
@RequestMapping("/api/v1/calls/direct")
public class DirectCallController {

    private final CallService callService;

    public DirectCallController(CallService callService) {
        this.callService = callService;
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public CallDto startDirectCall(
            @AuthenticationPrincipal CurrentUser user,
            @Valid @RequestBody StartDirectCallRequest request
    ) {
        return callService.startDirectCall(user, request.targetUserId(), request.type(), request.conversationId());
    }

    @GetMapping("/{targetUserId}/active")
    public ResponseEntity<ActiveCallDto> getActiveDirectCall(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID targetUserId
    ) {
        return callService.getActiveDirectCall(user.userId(), targetUserId)
                .map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.noContent().build());
    }
}
