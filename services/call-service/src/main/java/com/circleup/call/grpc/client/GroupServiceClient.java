package com.circleup.call.grpc.client;

import com.circleup.proto.group.GroupServiceGrpc;
import com.circleup.proto.group.IsMemberRequest;
import com.circleup.proto.group.NotifyGroupRequest;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import java.time.Duration;
import java.util.Collection;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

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
        IsMemberRequest request = IsMemberRequest.newBuilder()
                .setGroupId(groupId.toString())
                .setUserId(userId.toString())
                .build();
        try {
            return withDeadline().isMember(request).getIsMember();
        } catch (StatusRuntimeException ex) {
            if (ex.getStatus().getCode() == Status.Code.NOT_FOUND) {
                return false;
            }
            throw new GroupServiceException("IsMember", ex);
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
