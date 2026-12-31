package com.circleup.call.grpc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.circleup.call.grpc.client.GroupServiceClient;
import com.circleup.call.grpc.client.GroupServiceClient.DirectContact;
import com.circleup.call.grpc.client.GroupServiceClientProperties;
import com.circleup.call.grpc.client.GroupServiceException;
import com.circleup.proto.group.CanDirectCallRequest;
import com.circleup.proto.group.DirectContactResponse;
import com.circleup.proto.group.GetMemberIdsRequest;
import com.circleup.proto.group.GetMemberIdsResponse;
import com.circleup.proto.group.GroupServiceGrpc;
import com.circleup.proto.group.IsBlockedRequest;
import com.circleup.proto.group.IsBlockedResponse;
import com.circleup.proto.group.IsMemberRequest;
import com.circleup.proto.group.IsMemberResponse;
import com.circleup.proto.group.NotifyGroupRequest;
import com.circleup.proto.group.NotifyResponse;
import com.circleup.proto.group.NotifyUsersRequest;
import io.grpc.ManagedChannel;
import io.grpc.Server;
import io.grpc.Status;
import io.grpc.inprocess.InProcessChannelBuilder;
import io.grpc.inprocess.InProcessServerBuilder;
import io.grpc.stub.StreamObserver;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class GroupServiceClientTest {

    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID MEMBER = UUID.randomUUID();
    private static final UUID ADMIN = UUID.randomUUID();
    private static final UUID BLOCKED_USER = UUID.randomUUID();

    private final AtomicReference<Status> failWith = new AtomicReference<>();
    private final AtomicReference<NotifyGroupRequest> lastNotify = new AtomicReference<>();
    private final AtomicReference<NotifyUsersRequest> lastNotifyUsers = new AtomicReference<>();
    private Server server;
    private ManagedChannel channel;
    private GroupServiceClient client;

    @BeforeEach
    void startFakeGroupService() throws Exception {
        String name = InProcessServerBuilder.generateName();
        server = InProcessServerBuilder.forName(name).directExecutor().addService(new GroupServiceGrpc.GroupServiceImplBase() {
            @Override
            public void isMember(IsMemberRequest request, StreamObserver<IsMemberResponse> observer) {
                if (failWith.get() != null) {
                    observer.onError(failWith.get().asRuntimeException());
                    return;
                }
                boolean inGroup = request.getGroupId().equals(GROUP.toString());
                IsMemberResponse.Builder response = IsMemberResponse.newBuilder();
                if (inGroup && request.getUserId().equals(MEMBER.toString())) {
                    response.setIsMember(true).setRole("MEMBER");
                } else if (inGroup && request.getUserId().equals(ADMIN.toString())) {
                    response.setIsMember(true).setRole(" admin ");
                }
                observer.onNext(response.build());
                observer.onCompleted();
            }

            @Override
            public void getMemberIds(GetMemberIdsRequest request, StreamObserver<GetMemberIdsResponse> observer) {
                if (failWith.get() != null) {
                    observer.onError(failWith.get().asRuntimeException());
                    return;
                }
                observer.onNext(GetMemberIdsResponse.newBuilder()
                        .addUserIds(MEMBER.toString()).addUserIds(ADMIN.toString()).build());
                observer.onCompleted();
            }

            @Override
            public void notifyUsers(NotifyUsersRequest request, StreamObserver<NotifyResponse> observer) {
                if (failWith.get() != null) {
                    observer.onError(failWith.get().asRuntimeException());
                    return;
                }
                lastNotifyUsers.set(request);
                observer.onNext(NotifyResponse.newBuilder()
                        .setSuccess(true).setNotifiedCount(request.getUserIdsCount()).build());
                observer.onCompleted();
            }

            @Override
            public void notifyGroup(NotifyGroupRequest request, StreamObserver<NotifyResponse> observer) {
                if (failWith.get() != null) {
                    observer.onError(failWith.get().asRuntimeException());
                    return;
                }
                lastNotify.set(request);
                observer.onNext(NotifyResponse.newBuilder().setSuccess(true).setNotifiedCount(4).build());
                observer.onCompleted();
            }

            @Override
            public void canDirectCall(CanDirectCallRequest request, StreamObserver<DirectContactResponse> observer) {
                if (failWith.get() != null) {
                    observer.onError(failWith.get().asRuntimeException());
                    return;
                }
                observer.onNext(DirectContactResponse.newBuilder()
                        .setAllowed(request.getCallerId().equals(MEMBER.toString())
                                && request.getTargetId().equals(ADMIN.toString()))
                        .setBlocked(request.getTargetId().equals(BLOCKED_USER.toString()))
                        .build());
                observer.onCompleted();
            }

            @Override
            public void isBlocked(IsBlockedRequest request, StreamObserver<IsBlockedResponse> observer) {
                if (failWith.get() != null) {
                    observer.onError(failWith.get().asRuntimeException());
                    return;
                }
                boolean blocked = request.getUserA().equals(BLOCKED_USER.toString())
                        || request.getUserB().equals(BLOCKED_USER.toString());
                observer.onNext(IsBlockedResponse.newBuilder().setBlocked(blocked).build());
                observer.onCompleted();
            }
        }).build().start();
        channel = InProcessChannelBuilder.forName(name).directExecutor().build();
        client = new GroupServiceClient(GroupServiceGrpc.newBlockingStub(channel), Duration.ofSeconds(2));
    }

    @AfterEach
    void stopFakeGroupService() {
        channel.shutdownNow();
        server.shutdownNow();
    }

    @Test
    void asksWhetherAUserIsAMember() {
        assertThat(client.isMember(GROUP, MEMBER)).isTrue();
        assertThat(client.isMember(GROUP, UUID.randomUUID())).isFalse();
    }

    @Test
    void aGroupThatDoesNotExistHasNoMembers() {
        failWith.set(Status.NOT_FOUND.withDescription("group not found"));

        assertThat(client.isMember(GROUP, MEMBER)).isFalse();
    }

    @Test
    void anyOtherFailureIsAGroupServiceException() {
        failWith.set(Status.UNAVAILABLE);
        assertThatThrownBy(() -> client.isMember(GROUP, MEMBER))
                .isInstanceOf(GroupServiceException.class)
                .hasMessageContaining("IsMember").hasMessageContaining("UNAVAILABLE");

        failWith.set(Status.PERMISSION_DENIED);
        assertThatThrownBy(() -> client.notifyGroup(GROUP, "T", "t", "m", List.of(), Map.of()))
                .isInstanceOf(GroupServiceException.class)
                .hasMessageContaining("NotifyGroup");
    }

    @Test
    void notifiesTheGroupExceptTheGivenUsers() {
        int notified = client.notifyGroup(GROUP, "CALL_RINGING", "Incoming audio call", "Tap to join",
                List.of(MEMBER), Map.of("callId", "c-1"));

        assertThat(notified).isEqualTo(4);
        NotifyGroupRequest request = lastNotify.get();
        assertThat(request.getGroupId()).isEqualTo(GROUP.toString());
        assertThat(request.getNotificationType()).isEqualTo("CALL_RINGING");
        assertThat(request.getTitle()).isEqualTo("Incoming audio call");
        assertThat(request.getMessage()).isEqualTo("Tap to join");
        assertThat(request.getExcludeUserIdsList()).containsExactly(MEMBER.toString());
        assertThat(request.getDataMap()).containsExactlyEntriesOf(Map.of("callId", "c-1"));
    }

    @Test
    void returnsTheMembersRoleInCapitals() {
        assertThat(client.memberRole(GROUP, MEMBER)).contains("MEMBER");
        assertThat(client.memberRole(GROUP, ADMIN)).contains("ADMIN");
        assertThat(client.memberRole(GROUP, UUID.randomUUID())).isEmpty();

        failWith.set(Status.NOT_FOUND);
        assertThat(client.memberRole(GROUP, MEMBER)).isEmpty();
    }

    @Test
    void listsTheMembers() {
        assertThat(client.getMemberIds(GROUP)).containsExactlyInAnyOrder(MEMBER, ADMIN);

        failWith.set(Status.NOT_FOUND);
        assertThat(client.getMemberIds(GROUP)).isEqualTo(Set.of());

        failWith.set(Status.UNAVAILABLE);
        assertThatThrownBy(() -> client.getMemberIds(GROUP))
                .isInstanceOf(GroupServiceException.class).hasMessageContaining("GetMemberIds");
    }

    @Test
    void notifiesTheGivenUsers() {
        int notified = client.notifyUsers(List.of(MEMBER), "CALL_DECLINED", "Call declined", "A member declined",
                Map.of("callId", "c-1"));

        assertThat(notified).isEqualTo(1);
        NotifyUsersRequest request = lastNotifyUsers.get();
        assertThat(request.getUserIdsList()).containsExactly(MEMBER.toString());
        assertThat(request.getNotificationType()).isEqualTo("CALL_DECLINED");
        assertThat(request.getTitle()).isEqualTo("Call declined");
        assertThat(request.getDataMap()).containsExactlyEntriesOf(Map.of("callId", "c-1"));

        failWith.set(Status.UNAVAILABLE);
        assertThatThrownBy(() -> client.notifyUsers(List.of(MEMBER), "T", "t", "m", Map.of()))
                .isInstanceOf(GroupServiceException.class).hasMessageContaining("NotifyUsers");
    }

    @Test
    void checksDirectCallsAndBlocksOverGrpc() {
        assertThat(client.canDirectCall(MEMBER, ADMIN)).isEqualTo(new DirectContact(true, false));
        assertThat(client.canDirectCall(ADMIN, MEMBER)).isEqualTo(new DirectContact(false, false));
        assertThat(client.canDirectCall(MEMBER, BLOCKED_USER)).isEqualTo(new DirectContact(false, true));

        assertThat(client.isBlocked(MEMBER, ADMIN)).isFalse();
        assertThat(client.isBlocked(MEMBER, BLOCKED_USER)).isTrue();
        assertThat(client.isBlocked(BLOCKED_USER, BLOCKED_USER)).isFalse();

        failWith.set(Status.UNAVAILABLE);
        assertThatThrownBy(() -> client.canDirectCall(MEMBER, ADMIN))
                .isInstanceOf(GroupServiceException.class).hasMessageContaining("CanDirectCall");
        assertThatThrownBy(() -> client.isBlocked(MEMBER, BLOCKED_USER))
                .isInstanceOf(GroupServiceException.class).hasMessageContaining("IsBlocked");
    }

    @Test
    void propertiesHaveSafeDefaults() {
        GroupServiceClientProperties defaults = new GroupServiceClientProperties(null, " ", null, null);

        assertThat(defaults.enabled()).isTrue();
        assertThat(defaults.host()).isEqualTo("localhost");
        assertThat(defaults.port()).isEqualTo(9087);
        assertThat(defaults.deadline()).isEqualTo(Duration.ofSeconds(2));
        assertThatThrownBy(() -> new GroupServiceClientProperties(true, "h", 0, null))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new GroupServiceClientProperties(true, "h", 9087, Duration.ZERO))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
