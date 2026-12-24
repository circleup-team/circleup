package com.circleup.chat.grpc.client;

import com.circleup.proto.group.GroupServiceGrpc;
import com.circleup.proto.group.IsMemberRequest;
import com.circleup.proto.group.IsMemberResponse;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import java.time.Duration;
import java.util.Locale;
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
}
