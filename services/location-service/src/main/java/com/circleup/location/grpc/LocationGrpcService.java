package com.circleup.location.grpc;

import com.circleup.location.rules.LocationRuleService;
import com.circleup.location.rules.LocationRuleValues;
import com.circleup.proto.location.v1.GetRulesRequest;
import com.circleup.proto.location.v1.GetRulesResponse;
import com.circleup.proto.location.v1.LocationServiceGrpc;
import io.grpc.Status;
import io.grpc.stub.StreamObserver;
import org.springframework.stereotype.Component;

@Component
public class LocationGrpcService extends LocationServiceGrpc.LocationServiceImplBase {
    private final LocationRuleService rules;

    public LocationGrpcService(LocationRuleService rules) {
        this.rules = rules;
    }

    @Override
    public void getRules(GetRulesRequest request, StreamObserver<GetRulesResponse> observer) {
        GetRulesResponse response;
        try {
            LocationRuleValues values = rules.effective(request.hasOrgId() ? request.getOrgId() : null,
                    request.hasRegion() ? request.getRegion() : null);
            response = GetRulesResponse.newBuilder()
                    .setLocationEnabled(values.locationEnabled())
                    .setMaxLiveShareDurationMinutes(values.maxLiveShareDurationMinutes())
                    .setMinSecondsBetweenUpdates(values.minSecondsBetweenUpdates())
                    .build();
        } catch (IllegalArgumentException ex) {
            observer.onError(Status.INVALID_ARGUMENT.withDescription("Invalid rule context").asRuntimeException());
            return;
        } catch (RuntimeException ex) {
            observer.onError(Status.INTERNAL.withDescription("Location rules unavailable").asRuntimeException());
            return;
        }
        observer.onNext(response);
        observer.onCompleted();
    }
}
