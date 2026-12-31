package com.circleup.call.grpc.client;

import com.circleup.proto.group.CanDirectCallRequest;
import com.circleup.proto.group.DirectContactResponse;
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
import java.util.Collection;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.stream.Collectors;

/**
 * The Group Service methods that Call Service uses.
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
     * @return every member of the group; empty if the group does not exist
     * @throws GroupServiceException if Group Service cannot answer
     */
    public Set<UUID> getMemberIds(UUID groupId) {
        GetMemberIdsRequest request = GetMemberIdsRequest.newBuilder().setGroupId(groupId.toString()).build();
        try {
            return withDeadline().getMemberIds(request).getUserIdsList().stream()
                    .map(UUID::fromString)
                    .collect(Collectors.toUnmodifiableSet());
        } catch (StatusRuntimeException ex) {
            if (ex.getStatus().getCode() == Status.Code.NOT_FOUND) {
                return Set.of();
            }
            throw new GroupServiceException("GetMemberIds", ex);
        }
    }

    /**
     * @return whether blocks and the privacy setting of {@code targetId} let {@code callerId} call them
     * @throws GroupServiceException if Group Service cannot answer
     */
    public DirectContact canDirectCall(UUID callerId, UUID targetId) {
        CanDirectCallRequest request = CanDirectCallRequest.newBuilder()
                .setCallerId(callerId.toString())
                .setTargetId(targetId.toString())
                .build();
        try {
            DirectContactResponse response = withDeadline().canDirectCall(request);
            return new DirectContact(response.getAllowed(), response.getBlocked());
        } catch (StatusRuntimeException ex) {
            throw new GroupServiceException("CanDirectCall", ex);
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
        IsBlockedRequest request = IsBlockedRequest.newBuilder()
                .setUserA(userA.toString())
                .setUserB(userB.toString())
                .build();
        try {
            return withDeadline().isBlocked(request).getBlocked();
        } catch (StatusRuntimeException ex) {
            throw new GroupServiceException("IsBlocked", ex);
        }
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

    private GroupServiceGrpc.GroupServiceBlockingStub withDeadline() {
        return stub.withDeadlineAfter(deadline.toMillis(), TimeUnit.MILLISECONDS);
    }
}
