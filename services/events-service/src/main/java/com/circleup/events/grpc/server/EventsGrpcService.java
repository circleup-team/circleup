package com.circleup.events.grpc.server;

import com.circleup.events.events.EventService;
import com.circleup.events.rules.EffectiveEventRules;
import com.circleup.events.rules.EventRuleService;
import com.circleup.proto.events.v1.CancelGroupEventsRequest;
import com.circleup.proto.events.v1.CancelGroupEventsResponse;
import com.circleup.proto.events.v1.EventsServiceGrpc;
import com.circleup.proto.events.v1.GetRulesRequest;
import com.circleup.proto.events.v1.GetRulesResponse;
import io.grpc.Status;
import io.grpc.stub.StreamObserver;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

/**
 * The gRPC methods of {@code events.proto}, served over mTLS on port 9084 by
 * {@link EventsGrpcServerLifecycle}. The callers are other CircleUp services: the certificate vouches
 * for them, so a request is trusted as given.
 */
@Service
public class EventsGrpcService extends EventsServiceGrpc.EventsServiceImplBase {

    private static final Logger log = LoggerFactory.getLogger(EventsGrpcService.class);

    private final EventRuleService ruleService;
    private final EventService eventService;

    public EventsGrpcService(EventRuleService ruleService, EventService eventService) {
        this.ruleService = ruleService;
        this.eventService = eventService;
    }

    @Override
    public void getRules(GetRulesRequest request, StreamObserver<GetRulesResponse> responseObserver) {
        EffectiveEventRules rules;
        try {
            rules = ruleService.getEffectiveRules(request.getOrgId(), request.getRegion());
        } catch (RuntimeException ex) {
            log.error("Could not load event rules", ex);
            responseObserver.onError(
                    Status.INTERNAL.withDescription("Could not load event rules").asRuntimeException());
            return;
        }
        responseObserver.onNext(GetRulesResponse.newBuilder()
                .setEventsEnabled(rules.eventsEnabled())
                .setMaxUpcomingEventsPerGroup(rules.maxUpcomingEventsPerGroup())
                .setMaxRemindersPerEvent(rules.maxRemindersPerEvent())
                .build());
        responseObserver.onCompleted();
    }

    /**
     * Cancels the group's events that have not ended and drops their pending reminders. Group Service
     * calls it when a group is deleted and tells the members itself. A repeat returns 0.
     */
    @Override
    public void cancelGroupEvents(
            CancelGroupEventsRequest request,
            StreamObserver<CancelGroupEventsResponse> responseObserver
    ) {
        UUID groupId;
        try {
            groupId = requiredUuid(request.getGroupId(), "group_id");
        } catch (IllegalArgumentException ex) {
            responseObserver.onError(Status.INVALID_ARGUMENT.withDescription(ex.getMessage()).asRuntimeException());
            return;
        }

        int cancelled;
        try {
            cancelled = eventService.cancelGroupEvents(groupId);
        } catch (RuntimeException ex) {
            log.error("Could not cancel the events of group {}", groupId, ex);
            responseObserver.onError(
                    Status.INTERNAL.withDescription("Could not cancel the group's events").asRuntimeException());
            return;
        }
        responseObserver.onNext(CancelGroupEventsResponse.newBuilder().setCancelledCount(cancelled).build());
        responseObserver.onCompleted();
    }

    private static UUID requiredUuid(String value, String field) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(field + " is required");
        }
        try {
            return UUID.fromString(value.trim());
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException(field + " is not a valid UUID");
        }
    }
}
