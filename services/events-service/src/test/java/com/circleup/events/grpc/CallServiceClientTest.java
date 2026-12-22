package com.circleup.events.grpc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.circleup.events.grpc.client.CallServiceClient;
import com.circleup.events.grpc.client.CallServiceClient.StartedCall;
import com.circleup.events.grpc.client.CallServiceClientProperties;
import com.circleup.events.grpc.client.CallServiceException;
import com.circleup.proto.call.v1.Call;
import com.circleup.proto.call.v1.CallServiceGrpc;
import com.circleup.proto.call.v1.CallStatus;
import com.circleup.proto.call.v1.CallType;
import com.circleup.proto.call.v1.StartCallRequest;
import com.circleup.proto.call.v1.StartCallResponse;
import com.google.protobuf.Timestamp;
import io.grpc.ManagedChannel;
import io.grpc.Server;
import io.grpc.Status;
import io.grpc.inprocess.InProcessChannelBuilder;
import io.grpc.inprocess.InProcessServerBuilder;
import io.grpc.stub.StreamObserver;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class CallServiceClientTest {

    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID USER = UUID.randomUUID();
    private static final UUID EVENT = UUID.randomUUID();
    private static final UUID CALL = UUID.randomUUID();
    private static final Instant STARTED = Instant.parse("2026-12-24T18:00:00.123456789Z");

    private final AtomicReference<StartCallRequest> lastRequest = new AtomicReference<>();
    private final AtomicReference<Status> failWith = new AtomicReference<>();
    private final AtomicReference<Call> answer = new AtomicReference<>();
    private Server server;
    private ManagedChannel channel;
    private CallServiceClient client;

    @BeforeEach
    void start() throws Exception {
        String name = InProcessServerBuilder.generateName();
        server = InProcessServerBuilder.forName(name).directExecutor().addService(new FakeCalls()).build().start();
        channel = InProcessChannelBuilder.forName(name).directExecutor().build();
        client = new CallServiceClient(CallServiceGrpc.newBlockingStub(channel), Duration.ofSeconds(2));
        answer.set(Call.newBuilder()
                .setCallId(CALL.toString())
                .setGroupId(GROUP.toString())
                .setType(CallType.CALL_TYPE_VIDEO)
                .setStatus(CallStatus.CALL_STATUS_RINGING)
                .setStartedBy(USER.toString())
                .setEventId(EVENT.toString())
                .setStartedAt(Timestamp.newBuilder()
                        .setSeconds(STARTED.getEpochSecond()).setNanos(STARTED.getNano()).build())
                .build());
    }

    @AfterEach
    void stop() {
        channel.shutdownNow();
        server.shutdownNow();
    }

    @Test
    void startsTheCallOfTheEventWithTheUsersRegionAndOrg() {
        StartedCall call = client.startCall(GROUP, USER, CallServiceClient.Type.VIDEO, EVENT, "IN-KL", "org-1");

        assertThat(call).isEqualTo(new StartedCall(CALL, GROUP, "VIDEO", "RINGING", USER, STARTED));
        assertThat(lastRequest.get()).isEqualTo(StartCallRequest.newBuilder()
                .setGroupId(GROUP.toString())
                .setStartedBy(USER.toString())
                .setType(CallType.CALL_TYPE_VIDEO)
                .setEventId(EVENT.toString())
                .setRegion("IN-KL")
                .setOrgId("org-1")
                .build());
    }

    @Test
    void sendsAnAudioCallAndAnEmptyOrgForAUserWithoutOne() {
        answer.set(answer.get().toBuilder().setType(CallType.CALL_TYPE_AUDIO).build());

        StartedCall call = client.startCall(GROUP, USER, CallServiceClient.Type.AUDIO, EVENT, "IN-KL", null);

        assertThat(call.type()).isEqualTo("AUDIO");
        assertThat(lastRequest.get().getType()).isEqualTo(CallType.CALL_TYPE_AUDIO);
        assertThat(lastRequest.get().getOrgId()).isEmpty();
    }

    @Test
    void keepsTheStatusCodeAndReasonOfARefusal() {
        failWith.set(Status.PERMISSION_DENIED.withDescription("Video calls are not allowed"));

        CallServiceException ex = catchThrowableOfType(CallServiceException.class,
                () -> client.startCall(GROUP, USER, CallServiceClient.Type.VIDEO, EVENT, "IN-KL", null));

        assertThat(ex.getCode()).isEqualTo(Status.Code.PERMISSION_DENIED);
        assertThat(ex.getDescription()).isEqualTo("Video calls are not allowed");
        assertThat(ex).hasMessage("Call Service StartCall failed with PERMISSION_DENIED");
    }

    @Test
    void aCallServiceThatIsDownIsUnavailable() {
        server.shutdownNow();

        CallServiceException ex = catchThrowableOfType(CallServiceException.class,
                () -> client.startCall(GROUP, USER, CallServiceClient.Type.AUDIO, EVENT, "IN-KL", null));

        assertThat(ex.getCode()).isEqualTo(Status.Code.UNAVAILABLE);
    }

    @Test
    void anAnswerThatIsNotValidIsAnInternalFailure() {
        answer.set(answer.get().toBuilder().setCallId("call-1").build());

        CallServiceException ex = catchThrowableOfType(CallServiceException.class,
                () -> client.startCall(GROUP, USER, CallServiceClient.Type.AUDIO, EVENT, "IN-KL", null));

        assertThat(ex.getCode()).isEqualTo(Status.Code.INTERNAL);
    }

    @Test
    void propertiesHaveDefaultsAndRejectBadValues() {
        CallServiceClientProperties defaults = new CallServiceClientProperties(null, " ", null, null);
        assertThat(defaults.enabled()).isTrue();
        assertThat(defaults.host()).isEqualTo("localhost");
        assertThat(defaults.port()).isEqualTo(9082);
        assertThat(defaults.deadline()).isEqualTo(Duration.ofSeconds(10));

        assertThatThrownBy(() -> new CallServiceClientProperties(true, "call-service", 0, null))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new CallServiceClientProperties(true, "call-service", 9082, Duration.ZERO))
                .isInstanceOf(IllegalArgumentException.class);
    }

    private final class FakeCalls extends CallServiceGrpc.CallServiceImplBase {
        @Override
        public void startCall(StartCallRequest request, StreamObserver<StartCallResponse> observer) {
            lastRequest.set(request);
            if (failWith.get() != null) {
                observer.onError(failWith.get().asRuntimeException());
                return;
            }
            observer.onNext(StartCallResponse.newBuilder().setCall(answer.get()).build());
            observer.onCompleted();
        }
    }
}
