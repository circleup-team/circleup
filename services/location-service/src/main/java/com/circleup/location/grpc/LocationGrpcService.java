package com.circleup.location.grpc;

import com.circleup.location.rules.LocationRuleService;
import com.circleup.location.rules.LocationRuleValues;
import com.circleup.proto.location.v1.GetRulesRequest;
import com.circleup.proto.location.v1.GetRulesResponse;
import com.circleup.proto.location.v1.LocationServiceGrpc;
import com.circleup.location.service.ShareService;
import com.circleup.proto.location.v1.StopUserSharesRequest;
import com.circleup.proto.location.v1.StopUserSharesResponse;
import java.util.UUID;
import io.grpc.Status;
import io.grpc.stub.StreamObserver;
import org.springframework.stereotype.Component;

@Component
public class LocationGrpcService extends LocationServiceGrpc.LocationServiceImplBase {
    private final LocationRuleService rules;

    private final ShareService lifecycle;

    public LocationGrpcService(LocationRuleService rules, ShareService lifecycle) {
        this.lifecycle = lifecycle;
        this.rules = rules;
    }

    private static UUID canonical(String raw) {
        UUID id = UUID.fromString(raw);
        if (!id.toString().equalsIgnoreCase(raw)) throw new IllegalArgumentException();
        return id;
    }

    @Override
    public void stopUserShares(StopUserSharesRequest request, StreamObserver<StopUserSharesResponse> observer) {
        UUID group, owner;
        try {
            if (request == null) throw new IllegalArgumentException();
            group = canonical(request.getGroupId());
            owner = request.hasUserId() ? canonical(request.getUserId()) : null;
        } catch (IllegalArgumentException invalid) {
            observer.onError(Status.INVALID_ARGUMENT.withDescription("Invalid group or user ID").asRuntimeException());
            return;
        }
        ShareService.Stopped stopped;
        try {
            stopped = lifecycle.stopGroup(group, owner);
        } catch (RuntimeException failure) {
            observer.onError(Status.INTERNAL.withDescription("Cleanup failed").asRuntimeException());
            return;
        }
        observer.onNext(StopUserSharesResponse.newBuilder().setStoppedCount(stopped.count())
                .setStoppedAt(com.google.protobuf.Timestamp.newBuilder()
                        .setSeconds(stopped.at().getEpochSecond()).setNanos(stopped.at().getNano())).build());
        observer.onCompleted();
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
