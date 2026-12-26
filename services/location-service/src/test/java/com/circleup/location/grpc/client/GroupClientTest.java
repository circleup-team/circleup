package com.circleup.location.grpc.client;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.proto.group.GetMemberIdsResponse;
import com.circleup.proto.group.GroupServiceGrpc.GroupServiceBlockingStub;
import com.circleup.proto.group.IsMemberResponse;
import io.grpc.Status;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

class GroupClientTest {
    private final UUID id = UUID.randomUUID();
    private final UUID me = UUID.randomUUID();
    private final UUID peer = UUID.randomUUID();
    private final GroupServiceBlockingStub stub = mock(GroupServiceBlockingStub.class);
    private final ChatClient chat = mock(ChatClient.class);
    private final GroupClient client = new GroupClient(stub, chat);

    @BeforeEach
    void noSuchGroup() {
        when(stub.withDeadlineAfter(anyLong(), any())).thenReturn(stub);
        when(stub.isMember(any())).thenReturn(IsMemberResponse.getDefaultInstance());
        when(stub.getMemberIds(any())).thenThrow(Status.NOT_FOUND.asRuntimeException());
    }

    @Test
    void groupsAreAnsweredByGroupServiceAlone() {
        when(stub.isMember(any())).thenReturn(IsMemberResponse.newBuilder().setIsMember(true).build());
        org.mockito.Mockito.doReturn(GetMemberIdsResponse.newBuilder().addAllUserIds(List.of(me.toString())).build())
                .when(stub).getMemberIds(any());
        assertThat(client.isMember(id, me)).isTrue();
        assertThat(client.memberIds(id)).containsExactly(me.toString());
        verify(chat, never()).directPeople(any());
    }

    @Test
    void theTwoPeopleOfADirectChatAreItsMembers() {
        when(chat.directPeople(id)).thenReturn(Set.of(me.toString(), peer.toString()));
        assertThat(client.isMember(id, me)).isTrue();
        assertThat(client.isMember(id, peer)).isTrue();
        assertThat(client.isMember(id, UUID.randomUUID())).isFalse();
        assertThat(client.memberIds(id)).containsExactlyInAnyOrder(me.toString(), peer.toString());
    }

    @Test
    void onlyTheOwnerAndAdminsOfAGroupAreAdmins() {
        for (var role : List.of("OWNER", "ADMIN", "MEMBER", "")) {
            when(stub.isMember(any())).thenReturn(IsMemberResponse.newBuilder().setIsMember(true).setRole(role).build());
            assertThat(client.isAdmin(id, me)).isEqualTo(role.equals("OWNER") || role.equals("ADMIN"));
        }
        when(stub.isMember(any())).thenReturn(IsMemberResponse.getDefaultInstance());
        when(chat.directPeople(id)).thenReturn(Set.of(me.toString(), peer.toString()));
        assertThat(client.isAdmin(id, me)).isFalse();
    }

    @Test
    void nobodyIsAMemberWhenTheyMayNotWriteOrThereIsNoChat() {
        when(chat.directPeople(id)).thenReturn(Set.of());
        assertThat(client.isMember(id, me)).isFalse();
        assertThat(client.memberIds(id)).isEmpty();
    }

    @Test
    void failsClosedWhenChatServiceCannotAnswer() {
        when(chat.directPeople(id)).thenThrow(Status.UNAVAILABLE.asRuntimeException());
        assertThatThrownBy(() -> client.isMember(id, me)).isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> client.memberIds(id)).isInstanceOf(ResponseStatusException.class);
    }
}
