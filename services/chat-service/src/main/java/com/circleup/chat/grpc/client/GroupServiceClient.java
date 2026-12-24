package com.circleup.chat.grpc.client;

import com.circleup.proto.group.GetGroupRequest;
import com.circleup.proto.group.GetMemberIdsRequest;
import com.circleup.proto.group.GroupServiceGrpc;
import com.circleup.proto.group.IsMemberRequest;
import com.circleup.proto.group.IsMemberResponse;
import com.circleup.proto.group.NotifyGroupRequest;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import java.time.Duration;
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

    private GroupServiceGrpc.GroupServiceBlockingStub stub() {
        return stub.withDeadlineAfter(deadline.toMillis(), TimeUnit.MILLISECONDS);
    }
}
