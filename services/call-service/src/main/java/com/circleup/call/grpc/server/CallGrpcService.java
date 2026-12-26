package com.circleup.call.grpc.server;

import com.circleup.call.calls.CallDto;
import com.circleup.call.calls.CallService;
import com.circleup.call.calls.StartCallCommand;
import com.circleup.call.exception.CallException;
import com.circleup.call.rules.CallRuleService;
import com.circleup.call.rules.EffectiveCallRules;
import com.circleup.proto.call.v1.Call;
import com.circleup.proto.call.v1.CallServiceGrpc;
import com.circleup.proto.call.v1.CallStatus;
import com.circleup.proto.call.v1.CallType;
import com.circleup.proto.call.v1.GetActiveCallRequest;
import com.circleup.proto.call.v1.GetActiveCallResponse;
import com.circleup.proto.call.v1.GetRulesRequest;
import com.circleup.proto.call.v1.GetRulesResponse;
import com.circleup.proto.call.v1.StartCallRequest;
import com.circleup.proto.call.v1.StartCallResponse;
import com.google.protobuf.Timestamp;
import io.grpc.Status;
import io.grpc.stub.StreamObserver;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

/**
 * The gRPC methods of {@code call.proto}, served over mTLS on port 9082 by
 * {@link CallGrpcServerLifecycle}. The callers are other CircleUp services (Events Service starts
 * the call of an event), so the user IDs in a request are trusted as given: the certificate
 * vouches for the service, which has checked its own user.
 */
@Service
public class CallGrpcService extends CallServiceGrpc.CallServiceImplBase {

    private static final Logger log = LoggerFactory.getLogger(CallGrpcService.class);

    private final CallRuleService ruleService;
    private final CallService callService;

    public CallGrpcService(CallRuleService ruleService, CallService callService) {
        this.ruleService = ruleService;
        this.callService = callService;
    }

    /**
     * Starts a call as {@code started_by} would from the app: the same rules, membership check and
     * one-open-call-per-group limit apply, and the other members are rung.
     */
    @Override
    public void startCall(StartCallRequest request, StreamObserver<StartCallResponse> responseObserver) {
        StartCallCommand command;
        try {
            command = new StartCallCommand(
                    requiredUuid(request.getGroupId(), "group_id"),
                    requiredUuid(request.getStartedBy(), "started_by"),
                    callType(request.getType()),
                    request.hasEventId() && !request.getEventId().isBlank()
                            ? uuid(request.getEventId(), "event_id")
                            : null,
                    required(request.getRegion(), "region"),
                    request.getOrgId());
        } catch (IllegalArgumentException ex) {
            responseObserver.onError(Status.INVALID_ARGUMENT.withDescription(ex.getMessage()).asRuntimeException());
            return;
        }

        CallDto call;
        try {
            call = callService.startCall(command);
        } catch (CallException ex) {
            responseObserver.onError(status(ex, true).asRuntimeException());
            return;
        } catch (RuntimeException ex) {
            log.error("Could not start a call in group {} for {}", command.groupId(), command.startedBy(), ex);
            responseObserver.onError(Status.INTERNAL.withDescription("Could not start the call").asRuntimeException());
            return;
        }
        responseObserver.onNext(StartCallResponse.newBuilder().setCall(toProto(call)).build());
        responseObserver.onCompleted();
    }

    /** The group's ringing or active call; a response without {@code call} if it has none. */
    @Override
    public void getActiveCall(GetActiveCallRequest request, StreamObserver<GetActiveCallResponse> responseObserver) {
        UUID groupId;
        try {
            groupId = requiredUuid(request.getGroupId(), "group_id");
        } catch (IllegalArgumentException ex) {
            responseObserver.onError(Status.INVALID_ARGUMENT.withDescription(ex.getMessage()).asRuntimeException());
            return;
        }

        Optional<CallDto> call;
        try {
            call = callService.findOpenCall(groupId);
        } catch (RuntimeException ex) {
            log.error("Could not look up the active call of group {}", groupId, ex);
            responseObserver.onError(
                    Status.INTERNAL.withDescription("Could not look up the active call").asRuntimeException());
            return;
        }
        GetActiveCallResponse.Builder response = GetActiveCallResponse.newBuilder();
        call.map(CallGrpcService::toProto).ifPresent(response::setCall);
        responseObserver.onNext(response.build());
        responseObserver.onCompleted();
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
                .setDirectCallsEnabled(rules.directCallsEnabled())
                .build());
        responseObserver.onCompleted();
    }

    /**
     * @param startCall whether a conflict is "the group already has a call" (StartCall), which
     *                  {@code call.proto} answers with ALREADY_EXISTS
     */
    static Status status(CallException ex, boolean startCall) {
        Status status = switch (ex.getReason()) {
            case FORBIDDEN -> Status.PERMISSION_DENIED;
            case NOT_FOUND -> Status.NOT_FOUND;
            case CONFLICT -> startCall ? Status.ALREADY_EXISTS : Status.FAILED_PRECONDITION;
            case UNAVAILABLE -> Status.UNAVAILABLE;
        };
        return status.withDescription(ex.getMessage());
    }

    static Call toProto(CallDto call) {
        Call.Builder builder = Call.newBuilder()
                .setCallId(call.callId().toString())
                .setCallScope(call.callScope().name())
                .setType(switch (call.type()) {
                    case AUDIO -> CallType.CALL_TYPE_AUDIO;
                    case VIDEO -> CallType.CALL_TYPE_VIDEO;
                })
                .setStatus(switch (call.status()) {
                    case RINGING -> CallStatus.CALL_STATUS_RINGING;
                    case ACTIVE -> CallStatus.CALL_STATUS_ACTIVE;
                    case ENDED -> CallStatus.CALL_STATUS_ENDED;
                })
                .setStartedBy(call.startedBy().toString())
                .setStartedAt(Timestamp.newBuilder()
                        .setSeconds(call.startedAt().getEpochSecond())
                        .setNanos(call.startedAt().getNano())
                        .build());
        if (call.groupId() != null) {
            builder.setGroupId(call.groupId().toString());
        }
        if (call.targetUserId() != null) {
            builder.setTargetUserId(call.targetUserId().toString());
        }
        if (call.eventId() != null) {
            builder.setEventId(call.eventId().toString());
        }
        return builder.build();
    }

    private static com.circleup.call.calls.CallType callType(CallType type) {
        return switch (type) {
            case CALL_TYPE_AUDIO -> com.circleup.call.calls.CallType.AUDIO;
            case CALL_TYPE_VIDEO -> com.circleup.call.calls.CallType.VIDEO;
            default -> throw new IllegalArgumentException("type must be CALL_TYPE_AUDIO or CALL_TYPE_VIDEO");
        };
    }

    private static String required(String value, String field) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(field + " is required");
        }
        return value;
    }

    private static UUID requiredUuid(String value, String field) {
        return uuid(required(value, field), field);
    }

    private static UUID uuid(String value, String field) {
        try {
            return UUID.fromString(value.trim());
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException(field + " is not a valid UUID");
        }
    }
}
