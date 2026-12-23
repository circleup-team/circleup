package com.circleup.group.cleanup;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;

import com.circleup.proto.events.v1.CancelGroupEventsRequest;
import com.circleup.proto.events.v1.CancelGroupEventsResponse;
import com.circleup.proto.events.v1.EventsServiceGrpc;
import com.circleup.proto.location.v1.LocationServiceGrpc;
import com.circleup.proto.location.v1.StopUserSharesRequest;
import com.circleup.proto.location.v1.StopUserSharesResponse;
import com.circleup.proto.media.v1.DeleteGroupMediaRequest;
import com.circleup.proto.media.v1.DeleteGroupMediaResponse;
import com.circleup.proto.media.v1.MediaServiceGrpc;
import io.grpc.ManagedChannel;
import io.grpc.Server;
import io.grpc.Status;
import io.grpc.inprocess.InProcessChannelBuilder;
import io.grpc.inprocess.InProcessServerBuilder;
import io.grpc.stub.StreamObserver;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class GrpcGroupCleanupClientTest {

    private Server server;
    private ManagedChannel channel;

    private List<StopUserSharesRequest> capturedStopRequests;
    private List<DeleteGroupMediaRequest> capturedMediaRequests;
    private List<CancelGroupEventsRequest> capturedEventRequests;
    private AtomicBoolean failLocationWithUnavailable;

    @BeforeEach
    void setUp() throws Exception {
        capturedStopRequests = new CopyOnWriteArrayList<>();
        capturedMediaRequests = new CopyOnWriteArrayList<>();
        capturedEventRequests = new CopyOnWriteArrayList<>();
        failLocationWithUnavailable = new AtomicBoolean(false);

        String serverName = InProcessServerBuilder.generateName();
        server = InProcessServerBuilder.forName(serverName)
                .directExecutor()
                .addService(new LocationServiceGrpc.LocationServiceImplBase() {
                    @Override
                    public void stopUserShares(
                            StopUserSharesRequest request,
                            StreamObserver<StopUserSharesResponse> responseObserver
                    ) {
                        if (failLocationWithUnavailable.get()) {
                            responseObserver.onError(Status.UNAVAILABLE
                                    .withDescription("location-service down")
                                    .asRuntimeException());
                            return;
                        }
                        capturedStopRequests.add(request);
                        responseObserver.onNext(StopUserSharesResponse.newBuilder().setStoppedCount(1).build());
                        responseObserver.onCompleted();
                    }
                })
                .addService(new MediaServiceGrpc.MediaServiceImplBase() {
                    @Override
                    public void deleteGroupMedia(
                            DeleteGroupMediaRequest request,
                            StreamObserver<DeleteGroupMediaResponse> responseObserver
                    ) {
                        capturedMediaRequests.add(request);
                        responseObserver.onNext(DeleteGroupMediaResponse.newBuilder()
                                .setDeletedAlbumsCount(2)
                                .setDeletedItemsCount(5)
                                .build());
                        responseObserver.onCompleted();
                    }
                })
                .addService(new EventsServiceGrpc.EventsServiceImplBase() {
                    @Override
                    public void cancelGroupEvents(
                            CancelGroupEventsRequest request,
                            StreamObserver<CancelGroupEventsResponse> responseObserver
                    ) {
                        capturedEventRequests.add(request);
                        responseObserver.onNext(CancelGroupEventsResponse.newBuilder()
                                .setCancelledCount(3)
                                .build());
                        responseObserver.onCompleted();
                    }
                })
                .build()
                .start();

        channel = InProcessChannelBuilder.forName(serverName).directExecutor().build();
    }

    @AfterEach
    void tearDown() {
        if (channel != null) {
            channel.shutdownNow();
        }
        if (server != null) {
            server.shutdownNow();
        }
    }

    @Test
    void stopUserSharesSendsGroupIdAndTargetUserId() {
        GrpcGroupCleanupClient client = newClient(true);
        UUID groupId = UUID.randomUUID();
        UUID userId = UUID.randomUUID();

        client.stopUserShares(groupId, userId);

        assertThat(capturedStopRequests).hasSize(1);
        StopUserSharesRequest req = capturedStopRequests.get(0);
        assertThat(req.getGroupId()).isEqualTo(groupId.toString());
        assertThat(req.hasUserId()).isTrue();
        assertThat(req.getUserId()).isEqualTo(userId.toString());
        assertThat(capturedMediaRequests).isEmpty();
        assertThat(capturedEventRequests).isEmpty();
    }

    @Test
    void cleanupDeletedGroupInvokesStopUserSharesDeleteGroupMediaAndCancelGroupEvents() {
        GrpcGroupCleanupClient client = newClient(true);
        UUID groupId = UUID.randomUUID();

        client.cleanupDeletedGroup(groupId);

        assertThat(capturedStopRequests).hasSize(1);
        StopUserSharesRequest stopReq = capturedStopRequests.get(0);
        assertThat(stopReq.getGroupId()).isEqualTo(groupId.toString());
        assertThat(stopReq.hasUserId()).isFalse();

        assertThat(capturedMediaRequests).hasSize(1);
        assertThat(capturedMediaRequests.get(0).getGroupId()).isEqualTo(groupId.toString());

        assertThat(capturedEventRequests).hasSize(1);
        assertThat(capturedEventRequests.get(0).getGroupId()).isEqualTo(groupId.toString());
    }

    @Test
    void downstreamFailureDoesNotAbortRemainingCleanupCallsOrThrow() {
        GrpcGroupCleanupClient client = newClient(true);
        failLocationWithUnavailable.set(true);
        UUID groupId = UUID.randomUUID();

        assertThatCode(() -> client.cleanupDeletedGroup(groupId)).doesNotThrowAnyException();

        assertThat(capturedStopRequests).isEmpty();
        assertThat(capturedMediaRequests).hasSize(1);
        assertThat(capturedEventRequests).hasSize(1);
    }

    @Test
    void disabledOrMissingCertsDegradesSafelyWithoutThrowing() {
        UUID groupId = UUID.randomUUID();
        UUID userId = UUID.randomUUID();

        GrpcGroupCleanupClient disabledClient = newClient(false);
        disabledClient.stopUserShares(groupId, userId);
        disabledClient.cleanupDeletedGroup(groupId);
        assertThat(capturedStopRequests).isEmpty();
        assertThat(capturedMediaRequests).isEmpty();
        assertThat(capturedEventRequests).isEmpty();

        GrpcGroupCleanupClient missingCertsClient = new GrpcGroupCleanupClient(
                new GroupCleanupProperties(true, Duration.ofSeconds(2), null, null, null),
                "/nonexistent/circleup/certs/path"
        );
        assertThatCode(() -> {
            missingCertsClient.stopUserShares(groupId, userId);
            missingCertsClient.cleanupDeletedGroup(groupId);
            missingCertsClient.destroy();
        }).doesNotThrowAnyException();
    }

    private GrpcGroupCleanupClient newClient(boolean enabled) {
        GroupCleanupProperties props = new GroupCleanupProperties(
                enabled,
                Duration.ofSeconds(2),
                GroupCleanupProperties.DEFAULT_LOCATION,
                GroupCleanupProperties.DEFAULT_MEDIA,
                GroupCleanupProperties.DEFAULT_EVENTS
        );
        return new GrpcGroupCleanupClient(
                props,
                LocationServiceGrpc.newBlockingStub(channel),
                MediaServiceGrpc.newBlockingStub(channel),
                EventsServiceGrpc.newBlockingStub(channel)
        );
    }
}
