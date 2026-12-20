package com.circleup.call.grpc.server;

import com.circleup.call.rules.CallRuleService;
import com.circleup.call.rules.EffectiveCallRules;
import com.circleup.proto.call.v1.CallServiceGrpc;
import com.circleup.proto.call.v1.GetRulesRequest;
import com.circleup.proto.call.v1.GetRulesResponse;
import io.grpc.Status;
import io.grpc.stub.StreamObserver;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

/**
 * The gRPC methods of {@code call.proto}. Only GetRules so far: StartCall, GetActiveCall and the
 * mTLS server on port 9082 come with D-06.
 */
@Service
public class CallGrpcService extends CallServiceGrpc.CallServiceImplBase {

    private static final Logger log = LoggerFactory.getLogger(CallGrpcService.class);

    private final CallRuleService ruleService;

    public CallGrpcService(CallRuleService ruleService) {
        this.ruleService = ruleService;
    }

    @Override
    public void getRules(GetRulesRequest request, StreamObserver<GetRulesResponse> responseObserver) {
        EffectiveCallRules rules;
        try {
            rules = ruleService.getEffectiveRules(request.getOrgId(), request.getRegion());
        } catch (RuntimeException ex) {
            log.error("Could not load call rules", ex);
            responseObserver.onError(
                    Status.INTERNAL.withDescription("Could not load call rules").asRuntimeException());
            return;
        }
        responseObserver.onNext(GetRulesResponse.newBuilder()
                .setCallsEnabled(rules.callsEnabled())
                .setMaxParticipants(rules.maxParticipants())
                .setMaxDurationMinutes(rules.maxDurationMinutes())
                .setVideoAllowed(rules.videoAllowed())
                .build());
        responseObserver.onCompleted();
    }
}
