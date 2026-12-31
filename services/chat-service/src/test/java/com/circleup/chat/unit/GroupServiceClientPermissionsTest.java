package com.circleup.chat.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.circleup.chat.grpc.client.GroupServiceClient;
import com.circleup.chat.grpc.client.GroupServiceException;
import com.circleup.proto.group.GetGroupPermissionsRequest;
import com.circleup.proto.group.GetGroupPermissionsResponse;
import com.circleup.proto.group.GroupServiceGrpc;
import io.grpc.ManagedChannel;
import io.grpc.Server;
import io.grpc.Status;
import io.grpc.inprocess.InProcessChannelBuilder;
import io.grpc.inprocess.InProcessServerBuilder;
import io.grpc.stub.StreamObserver;
import java.time.Duration;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;

class GroupServiceClientPermissionsTest {

    @Test
    void groupPermissionsDecodesResponseAndHandlesNotFoundAndFailures() throws Exception {
        UUID existingId = UUID.randomUUID();
        UUID missingId = UUID.randomUUID();
        UUID unavailableId = UUID.randomUUID();

        GroupServiceGrpc.GroupServiceImplBase impl = new GroupServiceGrpc.GroupServiceImplBase() {
            @Override
            public void getGroupPermissions(
                    GetGroupPermissionsRequest request,
                    StreamObserver<GetGroupPermissionsResponse> responseObserver
            ) {
                UUID reqId = UUID.fromString(request.getGroupId());
                if (reqId.equals(existingId)) {
                    responseObserver.onNext(GetGroupPermissionsResponse.newBuilder()
                            .setGroupId(existingId.toString())
                            .setSendMessagesMode("everyone")
                            .setEditInfoMode("owner_only")
                            .setInviteMembersMode("owner_only")
                            .setApproveNewMembers(true)
                            .setAllowMemberMedia(false)
                            .setAllowMemberFiles(true)
                            .setAllowMemberVoice(false)
                            .setAllowMemberPolls(true)
                            .setSlowModeSeconds(30)
                            .build());
                    responseObserver.onCompleted();
                    return;
                }
                if (reqId.equals(missingId)) {
                    responseObserver.onError(Status.NOT_FOUND.withDescription("missing").asRuntimeException());
                    return;
                }
                responseObserver.onError(Status.UNAVAILABLE.withDescription("down").asRuntimeException());
            }
        };

        String serverName = InProcessServerBuilder.generateName();
        Server server = InProcessServerBuilder.forName(serverName).directExecutor().addService(impl).build().start();
        ManagedChannel channel = InProcessChannelBuilder.forName(serverName).directExecutor().build();
        try {
            GroupServiceClient client = new GroupServiceClient(
                    GroupServiceGrpc.newBlockingStub(channel),
                    Duration.ofSeconds(2)
            );

            var snapshot = client.groupPermissions(existingId).orElseThrow();
            assertThat(snapshot.sendMessagesMode()).isEqualTo("EVERYONE");
            assertThat(snapshot.editInfoMode()).isEqualTo("OWNER_ONLY");
            assertThat(snapshot.inviteMembersMode()).isEqualTo("OWNER_ONLY");
            assertThat(snapshot.approveNewMembers()).isTrue();
            assertThat(snapshot.allowMemberMedia()).isFalse();
            assertThat(snapshot.allowMemberFiles()).isTrue();
            assertThat(snapshot.allowMemberVoice()).isFalse();
            assertThat(snapshot.allowMemberPolls()).isTrue();
            assertThat(snapshot.slowModeSeconds()).isEqualTo(30);

            assertThat(client.groupPermissions(missingId)).isEmpty();
            assertThatThrownBy(() -> client.groupPermissions(unavailableId))
                    .isInstanceOf(GroupServiceException.class);
        } finally {
            channel.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
            server.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
        }
    }
}
