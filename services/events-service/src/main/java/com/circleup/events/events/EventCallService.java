package com.circleup.events.events;

import com.circleup.common.security.CurrentUser;
import com.circleup.events.exception.EventException;
import com.circleup.events.exception.EventException.Reason;
import com.circleup.events.grpc.client.CallServiceClient;
import com.circleup.events.grpc.client.CallServiceClient.StartedCall;
import com.circleup.events.grpc.client.CallServiceException;
import com.circleup.events.grpc.client.GroupServiceClient;
import com.circleup.events.grpc.client.GroupServiceException;
import com.circleup.events.rules.EventRuleService;
import java.time.Clock;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/**
 * Calls an event's group together (FR-EVT-06), in one of two ways:
 *
 * <ul>
 *   <li>{@code CALL}: starts a group call for the event through Call Service's StartCall. Call
 *       Service applies its own rules (R-CALL-1, R-CALL-4), allows one open call per group and rings
 *       the other members itself, so nothing is sent from here.</li>
 *   <li>{@code NOTIFY}: sends the other members a "join now" notification through Group Service's
 *       NotifyGroup, without a call.</li>
 * </ul>
 *
 * <p>Only the organiser or a group owner or admin may do it, as for the other changes to an event,
 * and only while the event is scheduled and has not ended. Unlike the notices of new or changed
 * events, the call or notification is the whole request: if it fails, the request fails.
 */
@Service
public class EventCallService {

    /** {@code notification_type} of the NOTIFY mode. */
    public static final String NOTIFY_CALL = "EVENT_CALL";

    static final String MSG_CALL_NOT_ALLOWED = "You cannot start a call in this group";
    static final String MSG_CALL_IN_PROGRESS = "This group already has a call in progress";
    static final String MSG_CALL_UNAVAILABLE = "Could not reach Call Service. Try again";

    private static final Logger log = LoggerFactory.getLogger(EventCallService.class);

    private final EventService eventService;
    private final EventRuleService ruleService;
    private final GroupServiceClient groupService;
    private final CallServiceClient callService;
    private final Clock clock;

    @Autowired
    public EventCallService(
            EventService eventService,
            EventRuleService ruleService,
            GroupServiceClient groupService,
            CallServiceClient callService
    ) {
        this(eventService, ruleService, groupService, callService, Clock.systemUTC());
    }

    public EventCallService(
            EventService eventService,
            EventRuleService ruleService,
            GroupServiceClient groupService,
            CallServiceClient callService,
            Clock clock
    ) {
        this.eventService = eventService;
        this.ruleService = ruleService;
        this.groupService = groupService;
        this.callService = callService;
        this.clock = clock;
    }

    /**
     * Calls the event's group together.
     *
     * <ol>
     *   <li>R-EVT-1 of the user's org and region must allow events.</li>
     *   <li>The user must be the organiser or an owner or admin of the group; to someone outside
     *       the group the event does not exist.</li>
     *   <li>The event must be scheduled and not over.</li>
     * </ol>
     *
     * @throws EventException FORBIDDEN, NOT_FOUND, CONFLICT or UNAVAILABLE, with a message for the user
     */
    public EventCallResponse callGroup(CurrentUser user, UUID eventId, EventCallRequest request) {
        if (!ruleService.getEffectiveRules(user.orgId(), user.region()).eventsEnabled()) {
            throw new EventException(Reason.FORBIDDEN, EventService.MSG_EVENTS_DISABLED);
        }
        EventEntity event = eventService.requireManagedEvent(eventId, user.userId());
        if (event.isCancelled()) {
            throw new EventException(Reason.CONFLICT, EventStore.MSG_CANCELLED);
        }
        if (!event.isScheduledAndNotOver(clock.instant())) {
            throw new EventException(Reason.CONFLICT, EventStore.MSG_OVER);
        }

        return switch (request.mode()) {
            case CALL -> startCall(user, event, request.callType());
            case NOTIFY -> notifyMembers(user, event);
        };
    }

    private EventCallResponse startCall(CurrentUser user, EventEntity event, EventCallRequest.CallType type) {
        CallServiceClient.Type callType = type == EventCallRequest.CallType.VIDEO
                ? CallServiceClient.Type.VIDEO
                : CallServiceClient.Type.AUDIO;
        StartedCall call;
        try {
            call = callService.startCall(event.getGroupId(), user.userId(), callType, event.getId(), user.region(),
                    user.orgId());
        } catch (CallServiceException ex) {
            throw refused(event, ex);
        }
        log.info("Call {} started for event {} in group {} by {}", call.callId(), event.getId(), event.getGroupId(),
                user.userId());
        return EventCallResponse.called(event.getId(), call);
    }

    private EventCallResponse notifyMembers(CurrentUser user, EventEntity event) {
        Map<String, String> data = new LinkedHashMap<>();
        data.put("eventId", event.getId().toString());
        data.put("groupId", event.getGroupId().toString());
        data.put("title", event.getTitle());
        data.put("startsAt", event.getStartsAt().toString());
        data.put("calledBy", user.userId().toString());
        int notified;
        try {
            notified = groupService.notifyGroup(event.getGroupId(), NOTIFY_CALL, "Event call",
                    "Join now: " + event.getTitle(), List.of(user.userId()), data);
        } catch (GroupServiceException ex) {
            log.warn("Could not notify group {} for event {}", event.getGroupId(), event.getId(), ex);
            throw new EventException(Reason.UNAVAILABLE, EventService.MSG_GROUP_UNAVAILABLE, ex);
        }
        log.info("Group {} notified for event {} by {}: {} members", event.getGroupId(), event.getId(),
                user.userId(), notified);
        return EventCallResponse.notified(event.getId(), notified);
    }

    /** Call Service's answer, as one for the user. */
    private static EventException refused(EventEntity event, CallServiceException ex) {
        return switch (ex.getCode()) {
            // Calls are off, video is not allowed, or the user is no longer a member. Call Service's
            // reason is written for the user.
            case PERMISSION_DENIED -> new EventException(Reason.FORBIDDEN,
                    ex.getDescription() == null || ex.getDescription().isBlank()
                            ? MSG_CALL_NOT_ALLOWED
                            : ex.getDescription(), ex);
            case ALREADY_EXISTS -> new EventException(Reason.CONFLICT, MSG_CALL_IN_PROGRESS, ex);
            default -> {
                log.warn("Could not start the call of event {} in group {}", event.getId(), event.getGroupId(), ex);
                yield new EventException(Reason.UNAVAILABLE, MSG_CALL_UNAVAILABLE, ex);
            }
        };
    }
}
