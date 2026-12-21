package com.circleup.group.grpc;

import com.circleup.group.group.GroupEntity;
import com.circleup.group.group.GroupMemberEntity;
import com.circleup.group.group.GroupMemberRepository;
import com.circleup.group.group.GroupRepository;
import com.circleup.proto.group.GetGroupRequest;
import com.circleup.proto.group.GetGroupResponse;
import com.circleup.proto.group.GetMemberIdsRequest;
import com.circleup.proto.group.GetMemberIdsResponse;
import com.circleup.proto.group.GroupServiceGrpc;
import com.circleup.proto.group.IsMemberRequest;
import com.circleup.proto.group.IsMemberResponse;
import com.google.protobuf.Timestamp;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.stub.StreamObserver;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

/**
 * gRPC service adapter exposing Group Service internal contracts from {@code group.proto}.
 */
@Service
public class GroupGrpcService extends GroupServiceGrpc.GroupServiceImplBase {

    private static final Logger log = LoggerFactory.getLogger(GroupGrpcService.class);

    private final GroupRepository groupRepository;
    private final GroupMemberRepository groupMemberRepository;
    private final GroupMemberCache groupMemberCache;

    public GroupGrpcService(
            GroupRepository groupRepository,
            GroupMemberRepository groupMemberRepository,
            GroupMemberCache groupMemberCache
    ) {
        this.groupRepository = Objects.requireNonNull(groupRepository, "groupRepository must not be null");
        this.groupMemberRepository = Objects.requireNonNull(
                groupMemberRepository,
                "groupMemberRepository must not be null"
        );
        this.groupMemberCache = Objects.requireNonNull(groupMemberCache, "groupMemberCache must not be null");
    }

    @Override
    public void isMember(IsMemberRequest request, StreamObserver<IsMemberResponse> responseObserver) {
        executeUnary(responseObserver, "Unexpected failure executing IsMember over gRPC", () -> {
            IsMemberRequest safeRequest = requireRequest(request);
            UUID groupId = parseUuid(safeRequest.getGroupId(), "group_id");
            UUID userId = parseUuid(safeRequest.getUserId(), "user_id");

            boolean member = groupMemberCache.isMember(groupId, userId);
            if (!member) {
                return IsMemberResponse.newBuilder()
                        .setIsMember(false)
                        .build();
            }

            String role = groupMemberRepository.findByGroupIdAndUserId(groupId, userId)
                    .map(GroupMemberEntity::getRole)
                    .map(Enum::name)
                    .orElse("");
            return IsMemberResponse.newBuilder()
                    .setIsMember(true)
                    .setRole(role)
                    .build();
        });
    }

    @Override
    public void getMemberIds(GetMemberIdsRequest request, StreamObserver<GetMemberIdsResponse> responseObserver) {
        executeUnary(responseObserver, "Unexpected failure executing GetMemberIds over gRPC", () -> {
            GetMemberIdsRequest safeRequest = requireRequest(request);
            UUID groupId = parseUuid(safeRequest.getGroupId(), "group_id");

            List<String> memberIds = groupMemberCache.getMemberIds(groupId);
            if (memberIds.isEmpty() && !groupRepository.existsById(groupId)) {
                throw Status.NOT_FOUND
                        .withDescription("Group not found: " + groupId)
                        .asRuntimeException();
            }
            return GetMemberIdsResponse.newBuilder()
                    .addAllUserIds(memberIds)
                    .build();
        });
    }

    @Override
    public void getGroup(GetGroupRequest request, StreamObserver<GetGroupResponse> responseObserver) {
        executeUnary(responseObserver, "Unexpected failure executing GetGroup over gRPC", () -> {
            GetGroupRequest safeRequest = requireRequest(request);
            UUID groupId = parseUuid(safeRequest.getGroupId(), "group_id");

            GroupEntity group = groupRepository.findById(groupId)
                    .orElseThrow(() -> Status.NOT_FOUND
                            .withDescription("Group not found: " + groupId)
                            .asRuntimeException());
            long memberCount = groupMemberRepository.countByGroupId(groupId);

            GetGroupResponse.Builder builder = GetGroupResponse.newBuilder()
                    .setGroupId(group.getId().toString())
                    .setGroupName(group.getName())
                    .setDescription(group.getDescription() != null ? group.getDescription() : "")
                    .setOwnerId(group.getOwnerId().toString())
                    .setMemberCount((int) Math.min(Integer.MAX_VALUE, memberCount));

            Instant createdAt = group.getCreatedAt();
            if (createdAt != null) {
                builder.setCreatedAt(Timestamp.newBuilder()
                        .setSeconds(createdAt.getEpochSecond())
                        .setNanos(createdAt.getNano())
                        .build());
            }
            return builder.build();
        });
    }

    private static <T> void executeUnary(
            StreamObserver<T> responseObserver,
            String errorLogMessage,
            Supplier<T> action
    ) {
        try {
            T response = action.get();
            responseObserver.onNext(response);
            responseObserver.onCompleted();
        } catch (StatusRuntimeException ex) {
            responseObserver.onError(ex);
        } catch (IllegalArgumentException ex) {
            responseObserver.onError(Status.INVALID_ARGUMENT
                    .withDescription(ex.getMessage())
                    .asRuntimeException());
        } catch (RuntimeException ex) {
            log.error(errorLogMessage, ex);
            responseObserver.onError(Status.INTERNAL
                    .withDescription("Internal group service error")
                    .asRuntimeException());
        }
    }

    private static <T> T requireRequest(T request) {
        if (request == null) {
            throw new IllegalArgumentException("Request must not be null");
        }
        return request;
    }

    private static UUID parseUuid(String raw, String fieldName) {
        if (raw == null || raw.isBlank()) {
            throw new IllegalArgumentException(fieldName + " must not be blank");
        }
        try {
            return UUID.fromString(raw.trim());
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException(fieldName + " must be a valid UUID");
        }
    }
}
