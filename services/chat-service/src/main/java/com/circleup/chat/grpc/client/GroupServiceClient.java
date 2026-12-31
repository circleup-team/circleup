package com.circleup.chat.grpc.client;

import com.circleup.proto.group.CanDirectMessageRequest;
import com.circleup.proto.group.DirectContactResponse;
import com.circleup.proto.group.GetChatMemberAccessRequest;
import com.circleup.proto.group.GetChatMemberAccessResponse;
import com.circleup.proto.group.GetGroupPermissionsRequest;
import com.circleup.proto.group.GetGroupPermissionsResponse;
import com.circleup.proto.group.GetGroupRequest;
import com.circleup.proto.group.GetMemberIdsRequest;
import com.circleup.proto.group.GroupServiceGrpc;
import com.circleup.proto.group.IsBlockedRequest;
import com.circleup.proto.group.IsMemberRequest;
import com.circleup.proto.group.IsMemberResponse;
import com.circleup.proto.group.NotifyGroupRequest;
import com.circleup.proto.group.NotifyUsersRequest;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import java.time.Duration;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

/**
 * The Group Service methods that Chat Service uses.
 */
public class GroupServiceClient {

    private final GroupServiceGrpc.GroupServiceBlockingStub stub;
    private final Duration deadline;

    public GroupServiceClient(GroupServiceGrpc.GroupServiceBlockingStub stub, Duration deadline) {
        this.stub = Objects.requireNonNull(stub, "stub must not be null");
        this.deadline = Objects.requireNonNull(deadline, "deadline must not be null");
    }

    /**
     * @return false also when the group does not exist
     * @throws GroupServiceException if Group Service cannot answer
     */
    public boolean isMember(UUID groupId, UUID userId) {
        return memberRole(groupId, userId).isPresent();
    }

    /**
     * @return the user's role in the group ({@code OWNER}, {@code ADMIN} or {@code MEMBER}); empty
     *         if they are not a member or the group does not exist
     * @throws GroupServiceException if Group Service cannot answer
     */
    public Optional<String> memberRole(UUID groupId, UUID userId) {
        IsMemberRequest request = IsMemberRequest.newBuilder()
                .setGroupId(groupId.toString())
                .setUserId(userId.toString())
                .build();
        IsMemberResponse response;
        try {
            response = stub.withDeadlineAfter(deadline.toMillis(), TimeUnit.MILLISECONDS).isMember(request);
        } catch (StatusRuntimeException ex) {
            if (ex.getStatus().getCode() == Status.Code.NOT_FOUND) {
                return Optional.empty();
            }
            throw new GroupServiceException("IsMember", ex);
        }
        if (!response.getIsMember()) {
            return Optional.empty();
        }
        return Optional.of(response.getRole().trim().toUpperCase(Locale.ROOT));
    }

    /**
     * @return the IDs of the group's members; empty if the group does not exist
     * @throws GroupServiceException if Group Service cannot answer
     */
    public List<UUID> memberIds(UUID groupId) {
        GetMemberIdsRequest request = GetMemberIdsRequest.newBuilder().setGroupId(groupId.toString()).build();
        try {
            return stub().getMemberIds(request).getUserIdsList().stream().map(UUID::fromString).toList();
        } catch (StatusRuntimeException ex) {
            if (ex.getStatus().getCode() == Status.Code.NOT_FOUND) {
                return List.of();
            }
            throw new GroupServiceException("GetMemberIds", ex);
        }
    }

    /**
     * @return the group's name; empty if the group does not exist
     * @throws GroupServiceException if Group Service cannot answer
     */
    public Optional<String> groupName(UUID groupId) {
        GetGroupRequest request = GetGroupRequest.newBuilder().setGroupId(groupId.toString()).build();
        try {
            String name = stub().getGroup(request).getGroupName();
            return name.isBlank() ? Optional.empty() : Optional.of(name.trim());
        } catch (StatusRuntimeException ex) {
            if (ex.getStatus().getCode() == Status.Code.NOT_FOUND) {
                return Optional.empty();
            }
            throw new GroupServiceException("GetGroup", ex);
        }
    }

    /**
     * Stores a notification (the bell list) for every member of the group except
     * {@code excludeUserIds}, and pushes it to their open apps.
     *
     * @return how many members were notified
     * @throws GroupServiceException if Group Service cannot answer
     */
    public int notifyGroup(
            UUID groupId,
            String notificationType,
            String title,
            String message,
            Collection<UUID> excludeUserIds,
            Map<String, String> data
    ) {
        NotifyGroupRequest request = NotifyGroupRequest.newBuilder()
                .setGroupId(groupId.toString())
                .setNotificationType(notificationType)
                .setTitle(title)
                .setMessage(message)
                .addAllExcludeUserIds(excludeUserIds.stream().map(UUID::toString).toList())
                .putAllData(data)
                .build();
        try {
            return stub().notifyGroup(request).getNotifiedCount();
        } catch (StatusRuntimeException ex) {
            throw new GroupServiceException("NotifyGroup", ex);
        }
    }

    /**
     * Stores a notification for the specified users and pushes it over WebSocket.
     *
     * @return how many users were notified
     * @throws GroupServiceException if Group Service cannot answer
     */
    public int notifyUsers(
            Collection<UUID> userIds,
            String notificationType,
            String title,
            String message,
            Map<String, String> data
    ) {
        NotifyUsersRequest request = NotifyUsersRequest.newBuilder()
                .addAllUserIds(userIds.stream().map(UUID::toString).toList())
                .setNotificationType(notificationType)
                .setTitle(title)
                .setMessage(message)
                .putAllData(data)
                .build();
        try {
            return stub().notifyUsers(request).getNotifiedCount();
        } catch (StatusRuntimeException ex) {
            throw new GroupServiceException("NotifyUsers", ex);
        }
    }

    /**
     * @return whether blocks and the privacy setting of {@code targetId} let {@code senderId} message them
     * @throws GroupServiceException if Group Service cannot answer
     */
    public DirectContact canDirectMessage(UUID senderId, UUID targetId) {
        try {
            DirectContactResponse response = stub().canDirectMessage(CanDirectMessageRequest.newBuilder()
                    .setSenderId(senderId.toString())
                    .setTargetId(targetId.toString())
                    .build());
            return new DirectContact(response.getAllowed(), response.getBlocked());
        } catch (StatusRuntimeException ex) {
            throw new GroupServiceException("CanDirectMessage", ex);
        }
    }

    /**
     * Whether one person may contact another directly.
     *
     * @param blocked one of the two blocked the other, which is why it is refused
     */
    public record DirectContact(boolean allowed, boolean blocked) {
    }

    /**
     * @return whether either user has blocked the other
     * @throws GroupServiceException if Group Service cannot answer
     */
    public boolean isBlocked(UUID userA, UUID userB) {
        if (userA.equals(userB)) {
            return false;
        }
        try {
            return stub().isBlocked(IsBlockedRequest.newBuilder()
                    .setUserA(userA.toString())
                    .setUserB(userB.toString())
                    .build()).getBlocked();
        } catch (StatusRuntimeException ex) {
            throw new GroupServiceException("IsBlocked", ex);
        }
    }

    /**
     * @return the group's owner-managed permissions; empty if the group does not exist
     * @throws GroupServiceException if Group Service cannot answer
     */
    public Optional<GroupPermissionsSnapshot> groupPermissions(UUID groupId) {
        GetGroupPermissionsRequest request = GetGroupPermissionsRequest.newBuilder()
                .setGroupId(groupId.toString())
                .build();
        try {
            GetGroupPermissionsResponse response = stub().getGroupPermissions(request);
            return Optional.of(new GroupPermissionsSnapshot(
                    normalizeMode(response.getSendMessagesMode()),
                    normalizeMode(response.getEditInfoMode()),
                    normalizeMode(response.getInviteMembersMode()),
                    response.getApproveNewMembers(),
                    response.getAllowMemberMedia(),
                    response.getAllowMemberFiles(),
                    response.getAllowMemberVoice(),
                    response.getAllowMemberPolls(),
                    response.getAllowMemberPins(),
                    response.getSlowModeSeconds()
            ));
        } catch (StatusRuntimeException ex) {
            if (ex.getStatus().getCode() == Status.Code.NOT_FOUND) {
                return Optional.empty();
            }
            throw new GroupServiceException("GetGroupPermissions", ex);
        }
    }

    private static String normalizeMode(String raw) {
        if (raw == null || raw.isBlank()) {
            return "OWNER_ONLY";
        }
        return raw.trim().toUpperCase(Locale.ROOT);
    }

    /**
     * @return the user's effective chat access, permissions, and mute status for a group
     * @throws GroupServiceException if Group Service cannot answer
     */
    public Optional<ChatMemberAccessSnapshot> chatMemberAccess(UUID groupId, UUID userId) {
        GetChatMemberAccessRequest request = GetChatMemberAccessRequest.newBuilder()
                .setGroupId(groupId.toString())
                .setUserId(userId.toString())
                .build();
        try {
            GetChatMemberAccessResponse response = stub().getChatMemberAccess(request);
            Instant mutedUntil = response.getMutedUntil().isBlank()
                    ? null
                    : Instant.parse(response.getMutedUntil().trim());
            return Optional.of(new ChatMemberAccessSnapshot(
                    response.getIsMember(),
                    response.getRole().isBlank() ? "" : response.getRole().trim().toUpperCase(Locale.ROOT),
                    response.getChatMuted(),
                    mutedUntil,
                    normalizeMode(response.getSendMessagesMode()),
                    response.getAllowMemberMedia(),
                    response.getAllowMemberFiles(),
                    response.getAllowMemberVoice(),
                    response.getAllowMemberPolls(),
                    response.getAllowMemberPins(),
                    Math.max(0, response.getSlowModeSeconds()),
                    response.getFrozen()
            ));
        } catch (StatusRuntimeException ex) {
            if (ex.getStatus().getCode() == Status.Code.NOT_FOUND) {
                return Optional.of(ChatMemberAccessSnapshot.NON_MEMBER);
            }
            throw new GroupServiceException("GetChatMemberAccess", ex);
        }
    }

    public record ChatMemberAccessSnapshot(
            boolean member,
            String role,
            boolean chatMuted,
            Instant mutedUntil,
            String sendMessagesMode,
            boolean allowMemberMedia,
            boolean allowMemberFiles,
            boolean allowMemberVoice,
            boolean allowMemberPolls,
            boolean allowMemberPins,
            int slowModeSeconds,
            boolean frozen
    ) {
        public static final ChatMemberAccessSnapshot NON_MEMBER = new ChatMemberAccessSnapshot(
                false, "", false, null, "OWNER_ONLY", false, false, false, false, false, 0, false);
    }

    public record GroupPermissionsSnapshot(
            String sendMessagesMode,
            String editInfoMode,
            String inviteMembersMode,
            boolean approveNewMembers,
            boolean allowMemberMedia,
            boolean allowMemberFiles,
            boolean allowMemberVoice,
            boolean allowMemberPolls,
            boolean allowMemberPins,
            int slowModeSeconds
    ) {
        public static final GroupPermissionsSnapshot DEFAULTS = new GroupPermissionsSnapshot(
                "OWNER_ONLY",
                "OWNER_ONLY",
                "OWNER_ONLY",
                false,
                true,
                true,
                true,
                true,
                false,
                0
        );
    }

    private GroupServiceGrpc.GroupServiceBlockingStub stub() {
        return stub.withDeadlineAfter(deadline.toMillis(), TimeUnit.MILLISECONDS);
    }
}
