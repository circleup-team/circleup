package com.circleup.group.group;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.circleup.proto.auth.v1.AuthServiceGrpc;
import com.circleup.proto.auth.v1.GetUserRequest;
import com.circleup.proto.auth.v1.GetUserResponse;
import com.circleup.proto.auth.v1.GetUsersByIdsRequest;
import com.circleup.proto.auth.v1.GetUsersByIdsResponse;
import com.circleup.proto.auth.v1.UserSummary;
import com.google.protobuf.Timestamp;
import io.grpc.ManagedChannel;
import io.grpc.Server;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.inprocess.InProcessChannelBuilder;
import io.grpc.inprocess.InProcessServerBuilder;
import io.grpc.stub.StreamObserver;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

class GrpcAuthUserProfileLookupTest {

    @Test
    void findDisplayNamesBatchesRequestsFiltersBlankNamesAndDegradesOnUnavailable() throws Exception {
        UUID userA = UUID.randomUUID();
        UUID userB = UUID.randomUUID();
        AtomicInteger callCount = new AtomicInteger();

        AuthServiceGrpc.AuthServiceImplBase fakeAuth = new AuthServiceGrpc.AuthServiceImplBase() {
            @Override
            public void getUsersByIds(
                    GetUsersByIdsRequest request,
                    StreamObserver<GetUsersByIdsResponse> responseObserver
            ) {
                callCount.incrementAndGet();
                responseObserver.onNext(GetUsersByIdsResponse.newBuilder()
                        .addUsers(UserSummary.newBuilder()
                                .setUserId(userA.toString())
                                .setName("  Riya Patel  ")
                                .build())
                        .addUsers(UserSummary.newBuilder()
                                .setUserId(userB.toString())
                                .setName("   ")
                                .build())
                        .addUsers(UserSummary.newBuilder()
                                .setUserId("not-a-uuid")
                                .setName("Bad Id User")
                                .build())
                        .build());
                responseObserver.onCompleted();
            }
        };

        String serverName = InProcessServerBuilder.generateName();
        Server server = InProcessServerBuilder.forName(serverName).directExecutor().addService(fakeAuth).build().start();
        ManagedChannel channel = InProcessChannelBuilder.forName(serverName).directExecutor().build();
        try {
            GrpcAuthUserProfileLookup lookup = new GrpcAuthUserProfileLookup(
                    AuthServiceGrpc.newBlockingStub(channel),
                    Duration.ofSeconds(2)
            );
            List<UUID> manyIds = new ArrayList<>();
            manyIds.add(userA);
            manyIds.add(userB);
            for (int i = 0; i < 105; i++) {
                manyIds.add(UUID.randomUUID());
            }

            Map<UUID, String> names = lookup.findDisplayNames(manyIds);
            assertThat(callCount.get()).isEqualTo(2);
            assertThat(names).containsExactlyEntriesOf(Map.of(userA, "Riya Patel"));
        } finally {
            channel.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
            server.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
        }

        // Unavailable server falls back to empty map cleanly instead of throwing
        AuthServiceGrpc.AuthServiceImplBase unavailableAuth = new AuthServiceGrpc.AuthServiceImplBase() {
            @Override
            public void getUsersByIds(
                    GetUsersByIdsRequest request,
                    StreamObserver<GetUsersByIdsResponse> responseObserver
            ) {
                responseObserver.onError(Status.UNAVAILABLE.withDescription("auth down").asRuntimeException());
            }
        };
        String downServerName = InProcessServerBuilder.generateName();
        Server downServer = InProcessServerBuilder.forName(downServerName).directExecutor().addService(unavailableAuth).build().start();
        ManagedChannel downChannel = InProcessChannelBuilder.forName(downServerName).directExecutor().build();
        try {
            GrpcAuthUserProfileLookup downLookup = new GrpcAuthUserProfileLookup(
                    AuthServiceGrpc.newBlockingStub(downChannel),
                    Duration.ofSeconds(2)
            );
            assertThat(downLookup.findDisplayNames(List.of(userA))).isEmpty();
        } finally {
            downChannel.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
            downServer.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
        }
    }

    @Test
    void getAccountCreatedAtReturnsTimestampAndMapsUnknownOrUnavailableErrors() throws Exception {
        UUID knownUser = UUID.randomUUID();
        UUID missingUser = UUID.randomUUID();
        UUID noTimestampUser = UUID.randomUUID();
        UUID timeoutUser = UUID.randomUUID();
        Instant createdAt = Instant.parse("2026-10-01T08:30:15.123456Z");

        AuthServiceGrpc.AuthServiceImplBase fakeAuth = new AuthServiceGrpc.AuthServiceImplBase() {
            @Override
            public void getUser(
                    GetUserRequest request,
                    StreamObserver<GetUserResponse> responseObserver
            ) {
                String id = request.getUserId();
                if (knownUser.toString().equals(id)) {
                    responseObserver.onNext(GetUserResponse.newBuilder()
                            .setUser(UserSummary.newBuilder()
                                    .setUserId(id)
                                    .setCreatedAt(Timestamp.newBuilder()
                                            .setSeconds(createdAt.getEpochSecond())
                                            .setNanos(createdAt.getNano())
                                            .build())
                                    .build())
                            .build());
                    responseObserver.onCompleted();
                } else if (noTimestampUser.toString().equals(id)) {
                    responseObserver.onNext(GetUserResponse.newBuilder()
                            .setUser(UserSummary.newBuilder().setUserId(id).build())
                            .build());
                    responseObserver.onCompleted();
                } else if (timeoutUser.toString().equals(id)) {
                    responseObserver.onError(
                            Status.DEADLINE_EXCEEDED.withDescription("timed out").asRuntimeException());
                } else {
                    responseObserver.onError(
                            Status.NOT_FOUND.withDescription("User not found").asRuntimeException());
                }
            }
        };

        String serverName = InProcessServerBuilder.generateName();
        Server server = InProcessServerBuilder.forName(serverName).directExecutor().addService(fakeAuth).build().start();
        ManagedChannel channel = InProcessChannelBuilder.forName(serverName).directExecutor().build();
        try {
            GrpcAuthUserProfileLookup lookup = new GrpcAuthUserProfileLookup(
                    AuthServiceGrpc.newBlockingStub(channel),
                    Duration.ofSeconds(2)
            );

            assertThat(lookup.getAccountCreatedAt(knownUser)).isEqualTo(createdAt);

            assertThatThrownBy(() -> lookup.getAccountCreatedAt(missingUser))
                    .isInstanceOf(StatusRuntimeException.class)
                    .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                    .isEqualTo(Status.Code.NOT_FOUND);

            assertThatThrownBy(() -> lookup.getAccountCreatedAt(noTimestampUser))
                    .isInstanceOf(StatusRuntimeException.class)
                    .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                    .isEqualTo(Status.Code.UNAVAILABLE);

            assertThatThrownBy(() -> lookup.getAccountCreatedAt(timeoutUser))
                    .isInstanceOf(StatusRuntimeException.class)
                    .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                    .isEqualTo(Status.Code.UNAVAILABLE);
        } finally {
            channel.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
            server.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
        }

        GrpcAuthUserProfileLookup unconfigured = new GrpcAuthUserProfileLookup(
                "", "auth-service", 9081, Duration.ofSeconds(2));
        assertThatThrownBy(() -> unconfigured.getAccountCreatedAt(knownUser))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.UNAVAILABLE);
    }
}
