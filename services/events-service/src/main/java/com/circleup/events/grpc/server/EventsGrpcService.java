package com.circleup.events.grpc.server;

import com.circleup.events.rules.EffectiveEventRules;
import com.circleup.events.rules.EventRuleService;
import com.circleup.proto.events.v1.EventsServiceGrpc;
import com.circleup.proto.events.v1.GetRulesRequest;
import com.circleup.proto.events.v1.GetRulesResponse;
import io.grpc.Status;
import io.grpc.stub.StreamObserver;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

/**
 * The gRPC methods of {@code events.proto}. Only GetRules so far: CancelGroupEvents needs the event
 * lifecycle, and the mTLS server on port 9084 comes with it.
 */
@Service
public class EventsGrpcService extends EventsServiceGrpc.EventsServiceImplBase {

    private static final Logger log = LoggerFactory.getLogger(EventsGrpcService.class);

    private final EventRuleService ruleService;

    public EventsGrpcService(EventRuleService ruleService) {
        this.ruleService = ruleService;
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
}
