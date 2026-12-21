package com.circleup.group.grpc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.circleup.group.group.GroupEntity;
import com.circleup.group.group.GroupMemberEntity;
import com.circleup.group.group.GroupMemberRepository;
import com.circleup.group.group.GroupRepository;
import com.circleup.group.group.GroupRole;
import com.circleup.proto.group.GetGroupRequest;
import com.circleup.proto.group.GetGroupResponse;
import com.circleup.proto.group.GetMemberIdsRequest;
import com.circleup.proto.group.GetMemberIdsResponse;
import com.circleup.proto.group.GroupServiceGrpc;
import com.circleup.proto.group.IsMemberRequest;
import com.circleup.proto.group.IsMemberResponse;
import io.grpc.ManagedChannel;
import io.grpc.Server;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.inprocess.InProcessChannelBuilder;
import io.grpc.inprocess.InProcessServerBuilder;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class GroupGrpcServiceTest {

    private GroupRepository groupRepository;
    private GroupMemberRepository groupMemberRepository;
    private GroupMemberCache groupMemberCache;
    private Server server;
    private ManagedChannel channel;
    private GroupServiceGrpc.GroupServiceBlockingStub stub;

    @BeforeEach
    void setUp() throws Exception {
        groupRepository = mock(GroupRepository.class);
        groupMemberRepository = mock(GroupMemberRepository.class);
        groupMemberCache = mock(GroupMemberCache.class);

        GroupGrpcService service = new GroupGrpcService(
                groupRepository,
                groupMemberRepository,
                groupMemberCache
        );
        String serverName = InProcessServerBuilder.generateName();
        server = InProcessServerBuilder.forName(serverName)
                .directExecutor()
                .addService(service)
                .build()
                .start();
        channel = InProcessChannelBuilder.forName(serverName)
                .directExecutor()
                .build();
        stub = GroupServiceGrpc.newBlockingStub(channel);
    }

    @AfterEach
    void tearDown() throws Exception {
        channel.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
        server.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
    }

    @Test
    void isMemberReturnsMembershipAndRoleAndValidatesUuids() {
        UUID groupId = UUID.randomUUID();
        UUID memberId = UUID.randomUUID();
        UUID outsiderId = UUID.randomUUID();

        when(groupMemberCache.isMember(groupId, memberId)).thenReturn(true);
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, memberId))
                .thenReturn(Optional.of(new GroupMemberEntity(groupId, memberId, GroupRole.ADMIN)));
        when(groupMemberCache.isMember(groupId, outsiderId)).thenReturn(false);

        IsMemberResponse memberResponse = stub.isMember(IsMemberRequest.newBuilder()
                .setGroupId(groupId.toString())
                .setUserId(memberId.toString())
                .build());
        assertThat(memberResponse.getIsMember()).isTrue();
        assertThat(memberResponse.getRole()).isEqualTo("ADMIN");

        IsMemberResponse outsiderResponse = stub.isMember(IsMemberRequest.newBuilder()
                .setGroupId(groupId.toString())
                .setUserId(outsiderId.toString())
                .build());
        assertThat(outsiderResponse.getIsMember()).isFalse();
        assertThat(outsiderResponse.getRole()).isEmpty();

        assertThatThrownBy(() -> stub.isMember(IsMemberRequest.newBuilder()
                .setGroupId("not-a-uuid")
                .setUserId(memberId.toString())
                .build()))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.INVALID_ARGUMENT);
    }

    @Test
    void getMemberIdsReturnsCachedIdsAndNotFoundForMissingGroup() {
        UUID groupId = UUID.randomUUID();
        UUID missingGroupId = UUID.randomUUID();
        String u1 = UUID.randomUUID().toString();
        String u2 = UUID.randomUUID().toString();

        when(groupMemberCache.getMemberIds(groupId)).thenReturn(List.of(u1, u2));
        when(groupMemberCache.getMemberIds(missingGroupId)).thenReturn(List.of());
        when(groupRepository.existsById(missingGroupId)).thenReturn(false);

        GetMemberIdsResponse response = stub.getMemberIds(GetMemberIdsRequest.newBuilder()
                .setGroupId(groupId.toString())
                .build());
        assertThat(response.getUserIdsList()).containsExactly(u1, u2);
        verify(groupMemberCache).getMemberIds(groupId);
        verifyNoInteractions(groupRepository);

        assertThatThrownBy(() -> stub.getMemberIds(GetMemberIdsRequest.newBuilder()
                .setGroupId(missingGroupId.toString())
                .build()))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.NOT_FOUND);
    }

    @Test
    void getGroupMapsFieldsTimestampAndNotFoundError() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID missingGroupId = UUID.randomUUID();
        Instant createdAt = Instant.parse("2026-12-21T10:15:30.123456Z");

        GroupEntity group = new GroupEntity("Hiking Club", ownerId, "Weekend hikes", Map.of());
        group.setId(groupId);
        group.setCreatedAt(createdAt);

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(groupMemberRepository.countByGroupId(groupId)).thenReturn(7L);
        when(groupRepository.findById(missingGroupId)).thenReturn(Optional.empty());

        GetGroupResponse response = stub.getGroup(GetGroupRequest.newBuilder()
                .setGroupId(groupId.toString())
                .build());
        assertThat(response.getGroupId()).isEqualTo(groupId.toString());
        assertThat(response.getGroupName()).isEqualTo("Hiking Club");
        assertThat(response.getDescription()).isEqualTo("Weekend hikes");
        assertThat(response.getOwnerId()).isEqualTo(ownerId.toString());
        assertThat(response.getMemberCount()).isEqualTo(7);
        assertThat(response.getCreatedAt().getSeconds()).isEqualTo(createdAt.getEpochSecond());
        assertThat(response.getCreatedAt().getNanos()).isEqualTo(createdAt.getNano());

        assertThatThrownBy(() -> stub.getGroup(GetGroupRequest.newBuilder()
                .setGroupId(missingGroupId.toString())
                .build()))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.NOT_FOUND);

        assertThatThrownBy(() -> stub.getGroup(GetGroupRequest.newBuilder()
                .setGroupId(" ")
                .build()))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.INVALID_ARGUMENT);
    }
}
