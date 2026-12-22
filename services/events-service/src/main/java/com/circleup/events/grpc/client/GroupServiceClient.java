package com.circleup.events.grpc.client;

import com.circleup.proto.group.GetMemberIdsRequest;
import com.circleup.proto.group.GroupServiceGrpc;
import com.circleup.proto.group.IsMemberRequest;
import com.circleup.proto.group.IsMemberResponse;
import com.circleup.proto.group.NotifyGroupRequest;
import com.circleup.proto.group.NotifyUsersRequest;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import java.time.Duration;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

/**
 * The Group Service methods that Events Service uses.
 */
public class GroupServiceClient {

    private final GroupServiceGrpc.GroupServiceBlockingStub stub;
    private final Duration deadline;

    public GroupServiceClient(GroupServiceGrpc.GroupServiceBlockingStub stub, Duration deadline) {
        this.stub = Objects.requireNonNull(stub, "stub must not be null");
        this.deadline = Objects.requireNonNull(deadline, "deadline must not be null");
    }

    /**
     * @return the user's role in the group ({@code OWNER}, {@code ADMIN} or {@code MEMBER}; blank if
     *         Group Service did not say); empty if they are not a member or the group does not exist
     * @throws GroupServiceException if Group Service cannot answer
     */
    public Optional<String> memberRole(UUID groupId, UUID userId) {
        IsMemberRequest request = IsMemberRequest.newBuilder()
                .setGroupId(groupId.toString())
                .setUserId(userId.toString())
                .build();
        IsMemberResponse response;
        try {
            response = withDeadline().isMember(request);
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
     * Sends a notification to every member of the group except {@code excludeUserIds}.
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
            return withDeadline().notifyGroup(request).getNotifiedCount();
        } catch (StatusRuntimeException ex) {
            throw new GroupServiceException("NotifyGroup", ex);
        }
    }

    /**
     * @return the IDs of the group's members; empty if the group does not exist
     * @throws GroupServiceException if Group Service cannot answer, or answers with an ID that is not a UUID
     */
    public Set<UUID> memberIds(UUID groupId) {
        GetMemberIdsRequest request = GetMemberIdsRequest.newBuilder().setGroupId(groupId.toString()).build();
        List<String> ids;
        try {
            ids = withDeadline().getMemberIds(request).getUserIdsList();
        } catch (StatusRuntimeException ex) {
            if (ex.getStatus().getCode() == Status.Code.NOT_FOUND) {
                return Set.of();
            }
            throw new GroupServiceException("GetMemberIds", ex);
        }
        Set<UUID> members = new HashSet<>();
        for (String id : ids) {
            try {
                members.add(UUID.fromString(id.trim()));
            } catch (IllegalArgumentException ex) {
                throw new GroupServiceException("GetMemberIds", ex);
            }
        }
        return members;
    }

    /**
     * Sends a notification to the given users.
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
            return withDeadline().notifyUsers(request).getNotifiedCount();
        } catch (StatusRuntimeException ex) {
            throw new GroupServiceException("NotifyUsers", ex);
        }
    }

    private GroupServiceGrpc.GroupServiceBlockingStub withDeadline() {
        return stub.withDeadlineAfter(deadline.toMillis(), TimeUnit.MILLISECONDS);
    }
}
