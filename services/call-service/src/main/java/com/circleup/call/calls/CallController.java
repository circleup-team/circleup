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
 * Calls of a group. APISIX routes {@code /api/v1/groups/{groupId}/calls/**} here.
 */
@RestController
@RequestMapping("/api/v1/groups/{groupId}/calls")
public class CallController {

    private final CallService callService;

    public CallController(CallService callService) {
        this.callService = callService;
    }

    /** Starts a call and rings the other members, or those chosen. 409 if the group already has one. */
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public CallDto startCall(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId,
            @Valid @RequestBody StartCallRequest request
    ) {
        return callService.startCall(StartCallCommand.byUser(user, groupId, request));
    }

    /** The group's ringing or active call, with who is in it now; 204 if it has none. */
    @GetMapping("/active")
    public ResponseEntity<ActiveCallDto> getActiveCall(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID groupId) {
        return callService.getActiveCall(groupId, user.userId())
                .map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.noContent().build());
    }
}
