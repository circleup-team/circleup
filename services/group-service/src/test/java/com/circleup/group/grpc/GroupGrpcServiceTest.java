package com.circleup.group.grpc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.circleup.group.blocks.UserBlockRepository;
import com.circleup.group.friends.DirectContactService;
import com.circleup.group.group.GroupEntity;
import com.circleup.group.group.GroupMemberEntity;
import com.circleup.group.group.GroupMemberRepository;
import com.circleup.group.group.GroupRepository;
import com.circleup.group.group.GroupRole;
import com.circleup.group.notifications.NotificationResponse;
import com.circleup.group.notifications.NotificationService;
import com.circleup.group.permissions.GroupAccessMode;
import com.circleup.group.permissions.GroupPermissionsDto;
import com.circleup.group.permissions.GroupPermissionsService;
import com.circleup.proto.group.AreFriendsRequest;
import com.circleup.proto.group.CanDirectCallRequest;
import com.circleup.proto.group.CanDirectMessageRequest;
import com.circleup.proto.group.DirectContactResponse;
import com.circleup.proto.group.GetChatMemberAccessRequest;
import com.circleup.proto.group.GetChatMemberAccessResponse;
import com.circleup.proto.group.GetGroupPermissionsRequest;
import com.circleup.proto.group.GetGroupPermissionsResponse;
import com.circleup.proto.group.GetGroupRequest;
import com.circleup.proto.group.GetGroupResponse;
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
import com.circleup.proto.group.SharesGroupRequest;
import com.circleup.proto.group.SharesGroupResponse;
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
    private NotificationService notificationService;
    private UserBlockRepository userBlockRepository;
    private GroupPermissionsService groupPermissionsService;
    private DirectContactService directContactService;
    private Server server;
    private ManagedChannel channel;
    private GroupServiceGrpc.GroupServiceBlockingStub stub;

    @BeforeEach
    void setUp() throws Exception {
        groupRepository = mock(GroupRepository.class);
        groupMemberRepository = mock(GroupMemberRepository.class);
        groupMemberCache = mock(GroupMemberCache.class);
        notificationService = mock(NotificationService.class);
        userBlockRepository = mock(UserBlockRepository.class);
        groupPermissionsService = mock(GroupPermissionsService.class);

        GroupGrpcService service = new GroupGrpcService(
                groupRepository,
                groupMemberRepository,
                groupMemberCache,
                notificationService,
                userBlockRepository,
                true,
                true
        );
        service.setGroupPermissionsService(groupPermissionsService);
        directContactService = mock(DirectContactService.class);
        service.setDirectContactService(directContactService);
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

    @Test
    void notifyUsersAndNotifyGroupDelegateToNotificationServiceAndReturnCount() {
        UUID user1 = UUID.randomUUID();
        UUID user2 = UUID.randomUUID();
        UUID groupId = UUID.randomUUID();
        UUID excludedId = UUID.randomUUID();
        Instant now = Instant.parse("2026-12-22T14:00:00Z");

        when(notificationService.notifyUsers(
                List.of(user1, user2),
                "Call ring",
                "Incoming call",
                "CALL_RING",
                Map.of("room", "r-1")
        )).thenReturn(List.of(
                new NotificationResponse(UUID.randomUUID(), user1, null, "CALL_RING", "Call ring", "Incoming call", Map.of(), false, now),
                new NotificationResponse(UUID.randomUUID(), user2, null, "CALL_RING", "Call ring", "Incoming call", Map.of(), false, now)
        ));

        NotifyResponse usersResponse = stub.notifyUsers(NotifyUsersRequest.newBuilder()
                .addUserIds(user1.toString())
                .addUserIds(user2.toString())
                .setTitle("Call ring")
                .setMessage("Incoming call")
                .setNotificationType("CALL_RING")
                .putData("room", "r-1")
                .build());
        assertThat(usersResponse.getSuccess()).isTrue();
        assertThat(usersResponse.getNotifiedCount()).isEqualTo(2);

        when(notificationService.notifyGroup(
                groupId,
                "Expense split",
                "Dinner added",
                "EXPENSE_ADDED",
                List.of(excludedId),
                Map.of("expenseId", "e-9")
        )).thenReturn(List.of(
                new NotificationResponse(UUID.randomUUID(), user1, groupId, "EXPENSE_ADDED", "Expense split", "Dinner added", Map.of(), false, now)
        ));

        NotifyResponse groupResponse = stub.notifyGroup(NotifyGroupRequest.newBuilder()
                .setGroupId(groupId.toString())
                .setTitle("Expense split")
                .setMessage("Dinner added")
                .setNotificationType("EXPENSE_ADDED")
                .addExcludeUserIds(excludedId.toString())
                .putData("expenseId", "e-9")
                .build());
        assertThat(groupResponse.getSuccess()).isTrue();
        assertThat(groupResponse.getNotifiedCount()).isEqualTo(1);

        assertThatThrownBy(() -> stub.notifyUsers(NotifyUsersRequest.newBuilder()
                .setTitle("Empty targets")
                .setMessage("Body")
                .setNotificationType("INFO")
                .build()))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.INVALID_ARGUMENT);
    }

    @Test
    void sharesGroupReturnsSharedStatusHandlesSelfAndValidatesUuids() {
        UUID userA = UUID.randomUUID();
        UUID userB = UUID.randomUUID();
        UUID outsider = UUID.randomUUID();

        when(groupMemberRepository.existsSharedGroup(userA, userB)).thenReturn(true);
        when(groupMemberRepository.existsSharedGroup(userA, outsider)).thenReturn(false);

        SharesGroupResponse shared = stub.sharesGroup(SharesGroupRequest.newBuilder()
                .setUserA(userA.toString())
                .setUserB(userB.toString())
                .build());
        assertThat(shared.getSharesGroup()).isTrue();

        SharesGroupResponse notShared = stub.sharesGroup(SharesGroupRequest.newBuilder()
                .setUserA(userA.toString())
                .setUserB(outsider.toString())
                .build());
        assertThat(notShared.getSharesGroup()).isFalse();

        SharesGroupResponse selfCheck = stub.sharesGroup(SharesGroupRequest.newBuilder()
                .setUserA(userA.toString())
                .setUserB(userA.toString())
                .build());
        assertThat(selfCheck.getSharesGroup()).isFalse();
        verifyNoInteractions(groupRepository);

        assertThatThrownBy(() -> stub.sharesGroup(SharesGroupRequest.newBuilder()
                .setUserA("bad-uuid")
                .setUserB(userB.toString())
                .build()))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.INVALID_ARGUMENT);

        assertThatThrownBy(() -> stub.sharesGroup(SharesGroupRequest.newBuilder()
                .setUserA(userA.toString())
                .setUserB("")
                .build()))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.INVALID_ARGUMENT);
    }

    @Test
    void sharesGroupReturnsUnimplementedWhenFeatureFlagIsOff() throws Exception {
        GroupGrpcService disabledService = new GroupGrpcService(
                groupRepository,
                groupMemberRepository,
                groupMemberCache,
                notificationService,
                false
        );
        String disabledServerName = InProcessServerBuilder.generateName();
        Server disabledServer = InProcessServerBuilder.forName(disabledServerName)
                .directExecutor()
                .addService(disabledService)
                .build()
                .start();
        ManagedChannel disabledChannel = InProcessChannelBuilder.forName(disabledServerName)
                .directExecutor()
                .build();
        try {
            GroupServiceGrpc.GroupServiceBlockingStub disabledStub =
                    GroupServiceGrpc.newBlockingStub(disabledChannel);
            assertThatThrownBy(() -> disabledStub.sharesGroup(SharesGroupRequest.newBuilder()
                    .setUserA(UUID.randomUUID().toString())
                    .setUserB(UUID.randomUUID().toString())
                    .build()))
                    .isInstanceOf(StatusRuntimeException.class)
                    .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                    .isEqualTo(Status.Code.UNIMPLEMENTED);
        } finally {
            disabledChannel.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
            disabledServer.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
        }
    }

    @Test
    void isBlockedReportsDirectionalAndSymmetricBlocksAndValidatesUuids() {
        UUID userA = UUID.randomUUID();
        UUID userB = UUID.randomUUID();
        UUID userC = UUID.randomUUID();

        when(userBlockRepository.existsByIdBlockerIdAndIdBlockedId(userA, userB)).thenReturn(true);
        when(userBlockRepository.existsByIdBlockerIdAndIdBlockedId(userB, userA)).thenReturn(false);
        when(userBlockRepository.existsByIdBlockerIdAndIdBlockedId(userA, userC)).thenReturn(false);
        when(userBlockRepository.existsByIdBlockerIdAndIdBlockedId(userC, userA)).thenReturn(false);

        IsBlockedResponse aBlocksB = stub.isBlocked(IsBlockedRequest.newBuilder()
                .setUserA(userA.toString())
                .setUserB(userB.toString())
                .build());
        assertThat(aBlocksB.getBlocked()).isTrue();
        assertThat(aBlocksB.getBlockedByA()).isTrue();
        assertThat(aBlocksB.getBlockedByB()).isFalse();

        IsBlockedResponse bChecksA = stub.isBlocked(IsBlockedRequest.newBuilder()
                .setUserA(userB.toString())
                .setUserB(userA.toString())
                .build());
        assertThat(bChecksA.getBlocked()).isTrue();
        assertThat(bChecksA.getBlockedByA()).isFalse();
        assertThat(bChecksA.getBlockedByB()).isTrue();

        IsBlockedResponse clear = stub.isBlocked(IsBlockedRequest.newBuilder()
                .setUserA(userA.toString())
                .setUserB(userC.toString())
                .build());
        assertThat(clear.getBlocked()).isFalse();

        IsBlockedResponse self = stub.isBlocked(IsBlockedRequest.newBuilder()
                .setUserA(userA.toString())
                .setUserB(userA.toString())
                .build());
        assertThat(self.getBlocked()).isFalse();

        assertThatThrownBy(() -> stub.isBlocked(IsBlockedRequest.newBuilder()
                .setUserA("bad")
                .setUserB(userB.toString())
                .build()))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.INVALID_ARGUMENT);
    }

    @Test
    void friendsAndDirectContactAreAnsweredInTheDirectionAsked() {
        UUID a = UUID.randomUUID();
        UUID b = UUID.randomUUID();
        when(directContactService.areFriends(a, b)).thenReturn(true);
        when(directContactService.canDirectMessage(a, b)).thenReturn(new DirectContactService.Decision(true, false));
        when(directContactService.canDirectMessage(b, a)).thenReturn(new DirectContactService.Decision(false, false));
        when(directContactService.canDirectCall(a, b)).thenReturn(new DirectContactService.Decision(false, true));

        assertThat(stub.areFriends(AreFriendsRequest.newBuilder()
                .setUserA(a.toString()).setUserB(b.toString()).build()).getAreFriends()).isTrue();
        assertThat(stub.canDirectMessage(CanDirectMessageRequest.newBuilder()
                .setSenderId(a.toString()).setTargetId(b.toString()).build()).getAllowed()).isTrue();
        DirectContactResponse back = stub.canDirectMessage(CanDirectMessageRequest.newBuilder()
                .setSenderId(b.toString()).setTargetId(a.toString()).build());
        assertThat(back.getAllowed()).isFalse();
        assertThat(back.getBlocked()).isFalse();
        assertThat(stub.canDirectCall(CanDirectCallRequest.newBuilder()
                .setCallerId(a.toString()).setTargetId(b.toString()).build()).getBlocked()).isTrue();

        assertThatThrownBy(() -> stub.canDirectCall(CanDirectCallRequest.newBuilder()
                .setCallerId(a.toString()).setTargetId("nope").build()))
                .isInstanceOf(StatusRuntimeException.class)
                .hasMessageContaining("target_id");
    }

    @Test
    void getGroupPermissionsReturnsConfiguredRulesAndMapsErrors() {
        UUID groupId = UUID.randomUUID();
        UUID missingGroupId = UUID.randomUUID();

        when(groupPermissionsService.getPermissionsInternal(groupId)).thenReturn(new GroupPermissionsDto(
                groupId,
                GroupAccessMode.EVERYONE,
                GroupAccessMode.OWNER_ONLY,
                GroupAccessMode.EVERYONE,
                true,
                true,
                false,
                false,
                true,
                false,
                15
        ));
        when(groupPermissionsService.getPermissionsInternal(missingGroupId))
                .thenThrow(Status.NOT_FOUND.withDescription("Group not found").asRuntimeException());

        GetGroupPermissionsResponse response = stub.getGroupPermissions(GetGroupPermissionsRequest.newBuilder()
                .setGroupId(groupId.toString())
                .build());
        assertThat(response.getGroupId()).isEqualTo(groupId.toString());
        assertThat(response.getSendMessagesMode()).isEqualTo("EVERYONE");
        assertThat(response.getEditInfoMode()).isEqualTo("OWNER_ONLY");
        assertThat(response.getInviteMembersMode()).isEqualTo("EVERYONE");
        assertThat(response.getApproveNewMembers()).isTrue();
        assertThat(response.getAllowMemberMedia()).isTrue();
        assertThat(response.getAllowMemberFiles()).isFalse();
        assertThat(response.getAllowMemberVoice()).isFalse();
        assertThat(response.getAllowMemberPolls()).isTrue();
        assertThat(response.getSlowModeSeconds()).isEqualTo(15);

        assertThatThrownBy(() -> stub.getGroupPermissions(GetGroupPermissionsRequest.newBuilder()
                .setGroupId(missingGroupId.toString())
                .build()))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.NOT_FOUND);

        assertThatThrownBy(() -> stub.getGroupPermissions(GetGroupPermissionsRequest.newBuilder()
                .setGroupId("not-a-uuid")
                .build()))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.INVALID_ARGUMENT);
    }

    @Test
    void getChatMemberAccessReportsMutePermissionsAndOwnerOverride() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID memberId = UUID.randomUUID();
        UUID outsiderId = UUID.randomUUID();

        GroupEntity group = new GroupEntity("Rules Club", ownerId, null, Map.of());
        group.setId(groupId);
        GroupMemberEntity ownerMember = new GroupMemberEntity(groupId, ownerId, GroupRole.OWNER);
        GroupMemberEntity mutedMember = new GroupMemberEntity(groupId, memberId, GroupRole.MEMBER);
        mutedMember.setChatMutedUntil(Instant.now().plusSeconds(1200));

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, outsiderId)).thenReturn(Optional.empty());
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, memberId)).thenReturn(Optional.of(mutedMember));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, ownerId)).thenReturn(Optional.of(ownerMember));
        when(groupPermissionsService.getPermissionsInternal(groupId)).thenReturn(new GroupPermissionsDto(
                groupId, GroupAccessMode.EVERYONE, GroupAccessMode.OWNER_ONLY, GroupAccessMode.OWNER_ONLY,
                false, true, false, true, false, false, 15));

        GetChatMemberAccessResponse outsider = stub.getChatMemberAccess(GetChatMemberAccessRequest.newBuilder()
                .setGroupId(groupId.toString())
                .setUserId(outsiderId.toString())
                .build());
        assertThat(outsider.getIsMember()).isFalse();

        GetChatMemberAccessResponse member = stub.getChatMemberAccess(GetChatMemberAccessRequest.newBuilder()
                .setGroupId(groupId.toString())
                .setUserId(memberId.toString())
                .build());
        assertThat(member.getIsMember()).isTrue();
        assertThat(member.getRole()).isEqualTo("MEMBER");
        assertThat(member.getChatMuted()).isTrue();
        assertThat(member.getMutedUntil()).isNotBlank();
        assertThat(member.getSendMessagesMode()).isEqualTo("EVERYONE");
        assertThat(member.getAllowMemberFiles()).isFalse();
        assertThat(member.getAllowMemberPolls()).isFalse();
        assertThat(member.getSlowModeSeconds()).isEqualTo(15);

        GetChatMemberAccessResponse owner = stub.getChatMemberAccess(GetChatMemberAccessRequest.newBuilder()
                .setGroupId(groupId.toString())
                .setUserId(ownerId.toString())
                .build());
        assertThat(owner.getIsMember()).isTrue();
        assertThat(owner.getRole()).isEqualTo("OWNER");
        assertThat(owner.getChatMuted()).isFalse();
    }
}
