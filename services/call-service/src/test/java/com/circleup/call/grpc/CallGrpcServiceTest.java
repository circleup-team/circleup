package com.circleup.call.grpc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.circleup.call.calls.CallDto;
import com.circleup.call.calls.CallService;
import com.circleup.call.calls.CallStatus;
import com.circleup.call.calls.CallType;
import com.circleup.call.calls.StartCallCommand;
import com.circleup.call.exception.CallException;
import com.circleup.call.grpc.server.CallGrpcService;
import com.circleup.call.rules.CallRuleService;
import com.circleup.proto.call.v1.CallServiceGrpc;
import com.circleup.proto.call.v1.GetActiveCallRequest;
import com.circleup.proto.call.v1.GetActiveCallResponse;
import com.circleup.proto.call.v1.StartCallRequest;
import com.circleup.proto.call.v1.StartCallResponse;
import com.google.protobuf.Timestamp;
import io.grpc.ManagedChannel;
import io.grpc.Server;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.inprocess.InProcessChannelBuilder;
import io.grpc.inprocess.InProcessServerBuilder;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import java.util.function.UnaryOperator;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class CallGrpcServiceTest {

    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID CALLER = UUID.randomUUID();
    private static final UUID EVENT = UUID.randomUUID();
    private static final Instant STARTED = Instant.parse("2026-12-21T10:15:30.123456Z");

    private final CallService callService = mock(CallService.class);
    private Server server;
    private ManagedChannel channel;
    private CallServiceGrpc.CallServiceBlockingStub stub;

    @BeforeEach
    void startServer() throws Exception {
        String name = InProcessServerBuilder.generateName();
        server = InProcessServerBuilder.forName(name).directExecutor()
                .addService(new CallGrpcService(mock(CallRuleService.class), callService)).build().start();
        channel = InProcessChannelBuilder.forName(name).directExecutor().build();
        stub = CallServiceGrpc.newBlockingStub(channel);
    }

    @AfterEach
    void stopServer() {
        channel.shutdownNow();
        server.shutdownNow();
    }

    @Test
    void startsTheCallOfAnEventForTheUserWhoPressedCall() {
        CallDto call = new CallDto(UUID.randomUUID(), GROUP, CallType.VIDEO, CallStatus.RINGING, CALLER, EVENT,
                STARTED, null, null);
        when(callService.startCall(new StartCallCommand(GROUP, CALLER, CallType.VIDEO, EVENT, "IN-KL", "org-1")))
                .thenReturn(call);

        StartCallResponse response = stub.startCall(request(b -> b));

        assertThat(response.getCall().getCallId()).isEqualTo(call.callId().toString());
        assertThat(response.getCall().getGroupId()).isEqualTo(GROUP.toString());
        assertThat(response.getCall().getType()).isEqualTo(com.circleup.proto.call.v1.CallType.CALL_TYPE_VIDEO);
        assertThat(response.getCall().getStatus()).isEqualTo(com.circleup.proto.call.v1.CallStatus.CALL_STATUS_RINGING);
        assertThat(response.getCall().getStartedBy()).isEqualTo(CALLER.toString());
        assertThat(response.getCall().getEventId()).isEqualTo(EVENT.toString());
        assertThat(response.getCall().getStartedAt()).isEqualTo(
                Timestamp.newBuilder().setSeconds(STARTED.getEpochSecond()).setNanos(123_456_000).build());
    }

    @Test
    void aCallWithoutAnEventHasNoEventId() {
        when(callService.startCall(new StartCallCommand(GROUP, CALLER, CallType.AUDIO, null, "IN-KL", null)))
                .thenReturn(new CallDto(UUID.randomUUID(), GROUP, CallType.AUDIO, CallStatus.RINGING, CALLER, null,
                        STARTED, null, null));

        StartCallResponse response = stub.startCall(request(b -> b.clearEventId().clearOrgId()
                .setType(com.circleup.proto.call.v1.CallType.CALL_TYPE_AUDIO)));

        assertThat(response.getCall().hasEventId()).isFalse();
        assertThat(response.getCall().getType()).isEqualTo(com.circleup.proto.call.v1.CallType.CALL_TYPE_AUDIO);
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
            "group_id   |            | group_id is required",
            "group_id   | not-a-uuid | group_id is not a valid UUID",
            "started_by |            | started_by is required",
            "started_by | 42         | started_by is not a valid UUID",
            "event_id   | x          | event_id is not a valid UUID",
            "region     |            | region is required",
    })
    void refusesAnInvalidRequest(String field, String value, String message) {
        String text = value == null ? "" : value;
        StartCallRequest bad = request(b -> switch (field) {
            case "group_id" -> b.setGroupId(text);
            case "started_by" -> b.setStartedBy(text);
            case "event_id" -> b.setEventId(text);
            default -> b.setRegion(text);
        });

        assertStatus(() -> stub.startCall(bad), Status.Code.INVALID_ARGUMENT, message);
        verifyNoInteractions(callService);
    }

    @Test
    void refusesACallWithoutAType() {
        assertStatus(() -> stub.startCall(request(b -> b.clearType())), Status.Code.INVALID_ARGUMENT,
                "type must be CALL_TYPE_AUDIO or CALL_TYPE_VIDEO");
        assertStatus(() -> stub.startCall(request(b -> b.setTypeValue(7))), Status.Code.INVALID_ARGUMENT,
                "type must be CALL_TYPE_AUDIO or CALL_TYPE_VIDEO");
    }

    @ParameterizedTest
    @CsvSource({
            "FORBIDDEN,   PERMISSION_DENIED",
            "CONFLICT,    ALREADY_EXISTS",
            "UNAVAILABLE, UNAVAILABLE",
            "NOT_FOUND,   NOT_FOUND",
    })
    void answersEachRefusalAsCallProtoSays(CallException.Reason reason, Status.Code code) {
        when(callService.startCall(any())).thenThrow(new CallException(reason, "Because"));

        assertStatus(() -> stub.startCall(request(b -> b)), code, "Because");
    }

    @Test
    void hidesTheCauseOfAnUnexpectedFailure() {
        when(callService.startCall(any())).thenThrow(new IllegalStateException("password authentication failed"));

        assertStatus(() -> stub.startCall(request(b -> b)), Status.Code.INTERNAL, "Could not start the call");
    }

    @Test
    void returnsTheGroupsActiveCallOrNone() {
        CallDto call = new CallDto(UUID.randomUUID(), GROUP, CallType.AUDIO, CallStatus.ACTIVE, CALLER, null,
                STARTED, null, null);
        when(callService.findOpenCall(GROUP)).thenReturn(Optional.of(call));

        GetActiveCallResponse active = stub.getActiveCall(
                GetActiveCallRequest.newBuilder().setGroupId(GROUP.toString()).build());
        assertThat(active.hasCall()).isTrue();
        assertThat(active.getCall().getStatus()).isEqualTo(com.circleup.proto.call.v1.CallStatus.CALL_STATUS_ACTIVE);

        UUID quiet = UUID.randomUUID();
        when(callService.findOpenCall(quiet)).thenReturn(Optional.empty());
        assertThat(stub.getActiveCall(GetActiveCallRequest.newBuilder().setGroupId(quiet.toString()).build())
                .hasCall()).isFalse();
        verify(callService).findOpenCall(quiet);
    }

    @Test
    void getActiveCallNeedsAGroupId() {
        assertStatus(() -> stub.getActiveCall(GetActiveCallRequest.getDefaultInstance()),
                Status.Code.INVALID_ARGUMENT, "group_id is required");
        assertStatus(() -> stub.getActiveCall(GetActiveCallRequest.newBuilder().setGroupId("g-1").build()),
                Status.Code.INVALID_ARGUMENT, "group_id is not a valid UUID");

        when(callService.findOpenCall(GROUP)).thenThrow(new IllegalStateException("db down"));
        assertStatus(() -> stub.getActiveCall(GetActiveCallRequest.newBuilder().setGroupId(GROUP.toString()).build()),
                Status.Code.INTERNAL, "Could not look up the active call");
    }

    private static StartCallRequest request(UnaryOperator<StartCallRequest.Builder> change) {
        return change.apply(StartCallRequest.newBuilder()
                .setGroupId(GROUP.toString())
                .setStartedBy(CALLER.toString())
                .setType(com.circleup.proto.call.v1.CallType.CALL_TYPE_VIDEO)
                .setEventId(EVENT.toString())
                .setRegion("IN-KL")
                .setOrgId("org-1")).build();
    }

    private static void assertStatus(Runnable call, Status.Code code, String description) {
        StatusRuntimeException ex = catchThrowableOfType(StatusRuntimeException.class, call::run);
        assertThat(ex).as("expected a gRPC error").isNotNull();
        assertThat(ex.getStatus().getCode()).isEqualTo(code);
        assertThat(ex.getStatus().getDescription()).isEqualTo(description);
    }
}
