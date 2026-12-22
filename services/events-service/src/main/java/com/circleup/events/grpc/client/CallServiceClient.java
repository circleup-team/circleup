package com.circleup.events.grpc.client;

import com.circleup.proto.call.v1.Call;
import com.circleup.proto.call.v1.CallServiceGrpc;
import com.circleup.proto.call.v1.CallType;
import com.circleup.proto.call.v1.StartCallRequest;
import io.grpc.StatusRuntimeException;
import java.time.Duration;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

/**
 * The Call Service method that Events Service uses: StartCall, to call a group for an event (FR-EVT-06).
 */
public class CallServiceClient {

    private final CallServiceGrpc.CallServiceBlockingStub stub;
    private final Duration deadline;

    public CallServiceClient(CallServiceGrpc.CallServiceBlockingStub stub, Duration deadline) {
        this.stub = Objects.requireNonNull(stub, "stub must not be null");
        this.deadline = Objects.requireNonNull(deadline, "deadline must not be null");
    }

    /** Audio or video, as {@code call.proto} has it. */
    public enum Type {
        AUDIO, VIDEO
    }

    /**
     * A call that Call Service started.
     *
     * @param type   {@code AUDIO} or {@code VIDEO}
     * @param status {@code RINGING}, {@code ACTIVE} or {@code ENDED}
     */
    public record StartedCall(
            UUID callId,
            UUID groupId,
            String type,
            String status,
            UUID startedBy,
            Instant startedAt
    ) {
    }

    /**
     * Starts a call in the group for the event, as {@code startedBy} would from the app: Call Service
     * applies its rules and membership check, and rings the other members itself.
     *
     * @param orgId null if the user has no organisation
     * @throws CallServiceException if Call Service refuses the call or cannot answer; its status
     *                              code says which (PERMISSION_DENIED, ALREADY_EXISTS, UNAVAILABLE, ...)
     */
    public StartedCall startCall(UUID groupId, UUID startedBy, Type type, UUID eventId, String region, String orgId) {
        StartCallRequest request = StartCallRequest.newBuilder()
                .setGroupId(groupId.toString())
                .setStartedBy(startedBy.toString())
                .setType(type == Type.VIDEO ? CallType.CALL_TYPE_VIDEO : CallType.CALL_TYPE_AUDIO)
                .setEventId(eventId.toString())
                .setRegion(region)
                .setOrgId(orgId == null ? "" : orgId)
                .build();
        Call call;
        try {
            call = stub.withDeadlineAfter(deadline.toMillis(), TimeUnit.MILLISECONDS).startCall(request).getCall();
        } catch (StatusRuntimeException ex) {
            throw new CallServiceException("StartCall", ex);
        }
        try {
            return new StartedCall(
                    UUID.fromString(call.getCallId()),
                    UUID.fromString(call.getGroupId()),
                    switch (call.getType()) {
                        case CALL_TYPE_AUDIO -> "AUDIO";
                        case CALL_TYPE_VIDEO -> "VIDEO";
                        default -> throw new IllegalArgumentException("call type " + call.getType());
                    },
                    switch (call.getStatus()) {
                        case CALL_STATUS_RINGING -> "RINGING";
                        case CALL_STATUS_ACTIVE -> "ACTIVE";
                        case CALL_STATUS_ENDED -> "ENDED";
                        default -> throw new IllegalArgumentException("call status " + call.getStatus());
                    },
                    UUID.fromString(call.getStartedBy()),
                    Instant.ofEpochSecond(call.getStartedAt().getSeconds(), call.getStartedAt().getNanos()));
        } catch (IllegalArgumentException ex) {
            throw new CallServiceException("StartCall", ex);
        }
    }
}
