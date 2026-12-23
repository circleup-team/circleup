package com.circleup.location.grpc;

import com.circleup.location.rules.LocationRuleService;
import com.circleup.location.rules.LocationRuleValues;
import com.circleup.proto.location.v1.GetRulesRequest;
import com.circleup.proto.location.v1.GetRulesResponse;
import com.circleup.proto.location.v1.LocationServiceGrpc;
import com.circleup.proto.location.v1.StopUserSharesRequest;
import com.circleup.proto.location.v1.StopUserSharesResponse;
import com.circleup.location.service.ShareService;
import com.google.protobuf.Timestamp;
import io.grpc.Status;
import io.grpc.stub.StreamObserver;
import java.time.Clock;
import java.time.Instant;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

@Component
public class LocationGrpcService extends LocationServiceGrpc.LocationServiceImplBase {
    private static final Logger log = LoggerFactory.getLogger(LocationGrpcService.class);

    private final LocationRuleService rules;
    private final ShareService shares;
    private final Clock clock;

    public LocationGrpcService(LocationRuleService rules, ShareService shares, Clock clock) {
        this.rules = rules;
        this.shares = shares;
        this.clock = clock;
    }

    /**
     * Group Service calls this when a member leaves or is removed ({@code user_id} set) and when a
     * group is deleted ({@code user_id} absent), so nobody keeps sharing into a group they left.
     */
    @Override
    public void stopUserShares(StopUserSharesRequest request, StreamObserver<StopUserSharesResponse> observer) {
        UUID groupId;
        UUID userId;
        try {
            groupId = UUID.fromString(request.getGroupId().trim());
            userId = request.hasUserId() && !request.getUserId().isBlank()
                    ? UUID.fromString(request.getUserId().trim())
                    : null;
        } catch (IllegalArgumentException ex) {
            observer.onError(Status.INVALID_ARGUMENT.withDescription("group_id and user_id must be UUIDs")
                    .asRuntimeException());
            return;
        }
        int stopped;
        try {
            stopped = shares.stopGroupShares(groupId, userId);
        } catch (RuntimeException ex) {
            log.warn("StopUserShares failed for group {} user {}", groupId, userId, ex);
            observer.onError(Status.INTERNAL.withDescription("Could not stop location shares").asRuntimeException());
            return;
        }
        Instant now = clock.instant();
        observer.onNext(StopUserSharesResponse.newBuilder()
                .setStoppedCount(stopped)
                .setStoppedAt(Timestamp.newBuilder().setSeconds(now.getEpochSecond()).setNanos(now.getNano()))
                .build());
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
