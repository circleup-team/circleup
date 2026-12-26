package com.circleup.events.grpc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.circleup.events.grpc.client.ChatServiceClient;
import com.circleup.events.grpc.client.ChatServiceClient.DirectChat;
import com.circleup.events.grpc.client.ConversationClient;
import com.circleup.events.grpc.client.GroupServiceClient;
import com.circleup.events.grpc.client.GroupServiceClientProperties;
import com.circleup.events.grpc.client.GroupServiceException;
import com.circleup.proto.group.GetMemberIdsRequest;
import com.circleup.proto.group.GetMemberIdsResponse;
import com.circleup.proto.group.GroupServiceGrpc;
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

    private final AtomicReference<Status> failWith = new AtomicReference<>();
    private final AtomicReference<NotifyGroupRequest> lastNotify = new AtomicReference<>();
    private final AtomicReference<NotifyUsersRequest> lastNotifyUsers = new AtomicReference<>();
    private final AtomicReference<List<String>> memberIds = new AtomicReference<>();
    private Server server;
    private ManagedChannel channel;
    private GroupServiceClient client;

    @BeforeEach
    void start() throws Exception {
        String name = InProcessServerBuilder.generateName();
        server = InProcessServerBuilder.forName(name).directExecutor().addService(new FakeGroups()).build().start();
        channel = InProcessChannelBuilder.forName(name).directExecutor().build();
        client = new GroupServiceClient(GroupServiceGrpc.newBlockingStub(channel), Duration.ofSeconds(2));
        memberIds.set(List.of(MEMBER.toString(), " " + ADMIN + " "));
    }

    @AfterEach
    void stop() {
        channel.shutdownNow();
        server.shutdownNow();
    }

    @Test
    void returnsTheMembersRoleInUpperCase() {
        assertThat(client.memberRole(GROUP, MEMBER)).contains("MEMBER");
        assertThat(client.memberRole(GROUP, ADMIN)).contains("ADMIN");
        assertThat(client.memberRole(GROUP, UUID.randomUUID())).isEmpty();
    }

    @Test
    void asksChatServiceAboutWhatIsNoGroup() {
        ChatServiceClient chat = mock(ChatServiceClient.class);
        GroupServiceClient conversations = new ConversationClient(
                GroupServiceGrpc.newBlockingStub(channel), Duration.ofSeconds(2), chat);
        UUID asha = UUID.randomUUID();
        UUID ravi = UUID.randomUUID();
        when(chat.directChat(GROUP)).thenReturn(new DirectChat(Set.of(asha, ravi), true));

        assertThat(conversations.memberRole(GROUP, ADMIN)).contains("ADMIN");
        assertThat(conversations.memberIds(GROUP)).containsExactlyInAnyOrder(MEMBER, ADMIN);
        conversations.notifyGroup(GROUP, "EVENT_CREATED", "t", "m", List.of(ADMIN), Map.of());
        assertThat(lastNotify.get().getGroupId()).isEqualTo(GROUP.toString());
        verifyNoInteractions(chat);

        memberIds.set(List.of());
        assertThat(conversations.memberRole(GROUP, asha)).contains(ConversationClient.ROLE_DIRECT);
        assertThat(conversations.memberRole(GROUP, UUID.randomUUID())).isEmpty();
        assertThat(conversations.memberIds(GROUP)).containsExactlyInAnyOrder(asha, ravi);
        conversations.notifyGroup(GROUP, "EVENT_CREATED", "t", "m", List.of(asha), Map.of("eventId", "e"));
        assertThat(lastNotifyUsers.get().getUserIdsList()).containsExactly(ravi.toString());
        assertThat(lastNotifyUsers.get().getDataMap())
                .containsEntry("conversationId", GROUP.toString()).containsEntry("eventId", "e");

        when(chat.directChat(GROUP)).thenReturn(new DirectChat(Set.of(asha, ravi), false));
        assertThat(conversations.memberRole(GROUP, ravi)).contains(ConversationClient.ROLE_DIRECT_READ_ONLY);
        assertThat(conversations.notifyGroup(GROUP, "EVENT_CREATED", "t", "m", List.of(asha), Map.of())).isZero();

        when(chat.directChat(GROUP)).thenThrow(Status.UNAVAILABLE.asRuntimeException());
        assertThatThrownBy(() -> conversations.memberRole(GROUP, asha)).isInstanceOf(GroupServiceException.class);
    }

    @Test
    void anUnknownGroupHasNoMembers() {
        failWith.set(Status.NOT_FOUND);

        assertThat(client.memberRole(GROUP, MEMBER)).isEmpty();
    }

    @Test
    void anyOtherFailureIsAGroupServiceException() {
        failWith.set(Status.UNAVAILABLE);

        assertThatThrownBy(() -> client.memberRole(GROUP, MEMBER))
                .isInstanceOf(GroupServiceException.class).hasMessageContaining("UNAVAILABLE");
        assertThatThrownBy(() -> client.notifyGroup(GROUP, "EVENT_CREATED", "t", "m", List.of(), Map.of()))
                .isInstanceOf(GroupServiceException.class).hasMessageContaining("NotifyGroup");
        assertThatThrownBy(() -> client.notifyUsers(List.of(MEMBER), "EVENT_REMINDER", "t", "m", Map.of()))
                .isInstanceOf(GroupServiceException.class).hasMessageContaining("NotifyUsers");
        assertThatThrownBy(() -> client.memberIds(GROUP))
                .isInstanceOf(GroupServiceException.class).hasMessageContaining("GetMemberIds");
    }

    @Test
    void listsTheMemberIdsOfAGroup() {
        assertThat(client.memberIds(GROUP)).containsExactlyInAnyOrder(MEMBER, ADMIN);

        failWith.set(Status.NOT_FOUND);
        assertThat(client.memberIds(GROUP)).isEmpty();
    }

    @Test
    void aMemberIdThatIsNotAUuidIsAGroupServiceException() {
        memberIds.set(List.of(MEMBER.toString(), "nobody"));

        assertThatThrownBy(() -> client.memberIds(GROUP))
                .isInstanceOf(GroupServiceException.class).hasMessageContaining("GetMemberIds");
    }

    @Test
    void notifiesTheGivenUsers() {
        int notified = client.notifyUsers(List.of(MEMBER, ADMIN), "EVENT_REMINDER", "Event reminder",
                "Picnic starts in 1 hour", Map.of("eventId", "e-1"));

        assertThat(notified).isEqualTo(2);
        NotifyUsersRequest request = lastNotifyUsers.get();
        assertThat(request.getUserIdsList()).containsExactly(MEMBER.toString(), ADMIN.toString());
        assertThat(request.getNotificationType()).isEqualTo("EVENT_REMINDER");
        assertThat(request.getMessage()).isEqualTo("Picnic starts in 1 hour");
        assertThat(request.getDataMap()).containsEntry("eventId", "e-1");
    }

    @Test
    void notifiesTheGroupExceptTheGivenUsers() {
        int notified = client.notifyGroup(GROUP, "EVENT_CREATED", "New event", "New event: Picnic",
                List.of(ADMIN), Map.of("eventId", "e-1"));

        assertThat(notified).isEqualTo(5);
        NotifyGroupRequest request = lastNotify.get();
        assertThat(request.getGroupId()).isEqualTo(GROUP.toString());
        assertThat(request.getNotificationType()).isEqualTo("EVENT_CREATED");
        assertThat(request.getExcludeUserIdsList()).containsExactly(ADMIN.toString());
        assertThat(request.getDataMap()).containsEntry("eventId", "e-1");
    }

    @Test
    void propertiesHaveSafeDefaultsAndRefuseNonsense() {
        GroupServiceClientProperties defaults = new GroupServiceClientProperties(null, " ", null, null);
        assertThat(defaults.enabled()).isTrue();
        assertThat(defaults.host()).isEqualTo("localhost");
        assertThat(defaults.port()).isEqualTo(9087);
        assertThat(defaults.deadline()).isEqualTo(Duration.ofSeconds(2));
        assertThatThrownBy(() -> new GroupServiceClientProperties(true, "g", 0, null))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new GroupServiceClientProperties(true, "g", 9087, Duration.ZERO))
                .isInstanceOf(IllegalArgumentException.class);
    }

    private class FakeGroups extends GroupServiceGrpc.GroupServiceImplBase {

        @Override
        public void isMember(IsMemberRequest request, StreamObserver<IsMemberResponse> observer) {
            if (failWith.get() != null) {
                observer.onError(failWith.get().asRuntimeException());
                return;
            }
            String role = request.getUserId().equals(MEMBER.toString()) ? "member"
                    : request.getUserId().equals(ADMIN.toString()) ? " ADMIN " : null;
            observer.onNext(role == null
                    ? IsMemberResponse.newBuilder().setIsMember(false).build()
                    : IsMemberResponse.newBuilder().setIsMember(true).setRole(role).build());
            observer.onCompleted();
        }

        @Override
        public void notifyGroup(NotifyGroupRequest request, StreamObserver<NotifyResponse> observer) {
            if (failWith.get() != null) {
                observer.onError(failWith.get().asRuntimeException());
                return;
            }
            lastNotify.set(request);
            observer.onNext(NotifyResponse.newBuilder().setSuccess(true).setNotifiedCount(5).build());
            observer.onCompleted();
        }

        @Override
        public void getMemberIds(GetMemberIdsRequest request, StreamObserver<GetMemberIdsResponse> observer) {
            if (failWith.get() != null) {
                observer.onError(failWith.get().asRuntimeException());
                return;
            }
            observer.onNext(GetMemberIdsResponse.newBuilder().addAllUserIds(memberIds.get()).build());
            observer.onCompleted();
        }

        @Override
        public void notifyUsers(NotifyUsersRequest request, StreamObserver<NotifyResponse> observer) {
            if (failWith.get() != null) {
                observer.onError(failWith.get().asRuntimeException());
                return;
            }
            lastNotifyUsers.set(request);
            observer.onNext(NotifyResponse.newBuilder().setSuccess(true)
                    .setNotifiedCount(request.getUserIdsCount()).build());
            observer.onCompleted();
        }
    }
}
