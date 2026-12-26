package com.circleup.call.calls;

import com.circleup.common.security.CurrentUser;
import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * One call, by its ID (FR-CALL-03 to FR-CALL-07). APISIX routes {@code /api/v1/calls/**} here.
 */
@RestController
@RequestMapping("/api/v1/calls/{callId}")
public class CallLifecycleController {

    private final CallLifecycleService lifecycle;

    public CallLifecycleController(CallLifecycleService lifecycle) {
        this.lifecycle = lifecycle;
    }

    /** The call and who is in it, with their microphone and camera state. */
    @GetMapping
    public CallDetailsDto getCall(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID callId) {
        return lifecycle.getCall(callId, user.userId());
    }

    /** Joins the call: the answer holds the LiveKit address and a token for the call's room. */
    @PostMapping("/join")
    public JoinCallResponse join(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID callId,
            @RequestBody(required = false) JoinCallRequest request
    ) {
        return lifecycle.join(callId, user, request);
    }

    /** Rings members who are not in the call. */
    @PostMapping("/ring")
    public RingResponse ring(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID callId,
            @Valid @RequestBody(required = false) RingRequest request
    ) {
        return lifecycle.ring(callId, user, request == null ? null : request.userIds());
    }

    /** Turns down the ring. */
    @PostMapping("/decline")
    public CallDto decline(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID callId) {
        return lifecycle.decline(callId, user.userId());
    }

    /** Leaves the call; the last one out ends it. */
    @PostMapping("/leave")
    public CallDto leave(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID callId) {
        return lifecycle.leave(callId, user.userId());
    }

    /** Ends the call for everyone. */
    @PostMapping("/end")
    public CallDto end(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID callId) {
        return lifecycle.end(callId, user.userId());
    }

    /** Mutes or unmutes, turns the camera on or off. */
    @PatchMapping("/media")
    public ParticipantDto updateMedia(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID callId,
            @Valid @RequestBody UpdateMediaRequest request
    ) {
        return lifecycle.updateMedia(callId, user, request);
    }
}
