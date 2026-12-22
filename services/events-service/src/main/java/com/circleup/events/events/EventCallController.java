package com.circleup.events.events;

import com.circleup.common.security.CurrentUser;
import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * "Call the group" on an event (FR-EVT-06). APISIX routes {@code /api/v1/events/**} here.
 */
@RestController
@RequestMapping("/api/v1/events")
public class EventCallController {

    private final EventCallService eventCallService;

    public EventCallController(EventCallService eventCallService) {
        this.eventCallService = eventCallService;
    }

    /**
     * {@code CALL} starts a group call for the event and answers 201 with it; {@code NOTIFY} sends
     * the members a "join now" notification and answers 200 with how many were reached.
     */
    @PostMapping("/{eventId}/call")
    public ResponseEntity<EventCallResponse> callGroup(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID eventId,
            @Valid @RequestBody EventCallRequest request
    ) {
        EventCallResponse response = eventCallService.callGroup(user, eventId, request);
        return ResponseEntity.status(response.mode() == EventCallMode.CALL ? HttpStatus.CREATED : HttpStatus.OK)
                .body(response);
    }
}
