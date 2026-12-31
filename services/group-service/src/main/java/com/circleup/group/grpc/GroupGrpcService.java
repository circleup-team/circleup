package com.circleup.group.grpc;

import com.circleup.group.blocks.UserBlockRepository;
import com.circleup.group.friends.DirectContactService;
import com.circleup.group.group.GroupEntity;
import com.circleup.group.group.GroupMemberEntity;
import com.circleup.group.group.GroupMemberRepository;
import com.circleup.group.group.GroupRepository;
import com.circleup.group.notifications.NotificationResponse;
import com.circleup.group.notifications.NotificationService;
import com.circleup.group.permissions.GroupPermissionsDto;
import com.circleup.group.permissions.GroupPermissionsService;
import com.circleup.proto.group.AreFriendsRequest;
import com.circleup.proto.group.AreFriendsResponse;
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
import com.google.protobuf.Timestamp;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.stub.StreamObserver;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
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
    private final NotificationService notificationService;
    private final UserBlockRepository userBlockRepository;
    private final boolean sharesGroupEnabled;
    private final boolean blocksEnabled;
    private GroupPermissionsService groupPermissionsService;
    private DirectContactService directContactService;

    @Autowired
    public GroupGrpcService(
            GroupRepository groupRepository,
            GroupMemberRepository groupMemberRepository,
            GroupMemberCache groupMemberCache,
            NotificationService notificationService,
            UserBlockRepository userBlockRepository,
            @Value("${FEATURE_SHARES_GROUP:true}") boolean sharesGroupEnabled,
            @Value("${FEATURE_USER_BLOCKS:true}") boolean blocksEnabled
    ) {
        this.groupRepository = Objects.requireNonNull(groupRepository, "groupRepository must not be null");
        this.groupMemberRepository = Objects.requireNonNull(
                groupMemberRepository,
                "groupMemberRepository must not be null"
        );
        this.groupMemberCache = Objects.requireNonNull(groupMemberCache, "groupMemberCache must not be null");
        this.notificationService = notificationService;
        this.userBlockRepository = userBlockRepository;
        this.sharesGroupEnabled = sharesGroupEnabled;
        this.blocksEnabled = blocksEnabled;
    }

    @Autowired(required = false)
    public void setGroupPermissionsService(GroupPermissionsService groupPermissionsService) {
        this.groupPermissionsService = groupPermissionsService;
    }

    @Autowired(required = false)
    public void setDirectContactService(DirectContactService directContactService) {
        this.directContactService = directContactService;
    }

    public GroupGrpcService(
            GroupRepository groupRepository,
            GroupMemberRepository groupMemberRepository,
            GroupMemberCache groupMemberCache,
            NotificationService notificationService,
            boolean sharesGroupEnabled
    ) {
        this(groupRepository, groupMemberRepository, groupMemberCache, notificationService, null, sharesGroupEnabled, true);
    }

    public GroupGrpcService(
            GroupRepository groupRepository,
            GroupMemberRepository groupMemberRepository,
            GroupMemberCache groupMemberCache,
            NotificationService notificationService
    ) {
        this(groupRepository, groupMemberRepository, groupMemberCache, notificationService, null, true, true);
    }

    public GroupGrpcService(
            GroupRepository groupRepository,
            GroupMemberRepository groupMemberRepository,
            GroupMemberCache groupMemberCache
    ) {
        this(groupRepository, groupMemberRepository, groupMemberCache, null, null, true, true);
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

    @Override
    public void sharesGroup(SharesGroupRequest request, StreamObserver<SharesGroupResponse> responseObserver) {
        executeUnary(responseObserver, "Unexpected failure executing SharesGroup over gRPC", () -> {
            if (!sharesGroupEnabled) {
                throw Status.UNIMPLEMENTED
                        .withDescription("SharesGroup is turned off")
                        .asRuntimeException();
            }
            SharesGroupRequest safeRequest = requireRequest(request);
            UUID userA = parseUuid(safeRequest.getUserA(), "user_a");
            UUID userB = parseUuid(safeRequest.getUserB(), "user_b");
            boolean shared = !userA.equals(userB) && groupMemberRepository.existsSharedGroup(userA, userB);
            return SharesGroupResponse.newBuilder()
                    .setSharesGroup(shared)
                    .build();
        });
    }

    @Override
    public void isBlocked(IsBlockedRequest request, StreamObserver<IsBlockedResponse> responseObserver) {
        executeUnary(responseObserver, "Unexpected failure executing IsBlocked over gRPC", () -> {
            IsBlockedRequest safeRequest = requireRequest(request);
            UUID userA = parseUuid(safeRequest.getUserA(), "user_a");
            UUID userB = parseUuid(safeRequest.getUserB(), "user_b");
            if (!blocksEnabled || userBlockRepository == null || userA.equals(userB)) {
                return IsBlockedResponse.newBuilder()
                        .setBlocked(false)
                        .setBlockedByA(false)
                        .setBlockedByB(false)
                        .build();
            }
            boolean byA = userBlockRepository.existsByIdBlockerIdAndIdBlockedId(userA, userB);
            boolean byB = userBlockRepository.existsByIdBlockerIdAndIdBlockedId(userB, userA);
            return IsBlockedResponse.newBuilder()
                    .setBlocked(byA || byB)
                    .setBlockedByA(byA)
                    .setBlockedByB(byB)
                    .build();
        });
    }

    @Override
    public void areFriends(AreFriendsRequest request, StreamObserver<AreFriendsResponse> responseObserver) {
        executeUnary(responseObserver, "Unexpected failure executing AreFriends over gRPC", () -> {
            AreFriendsRequest safeRequest = requireRequest(request);
            UUID userA = parseUuid(safeRequest.getUserA(), "user_a");
            UUID userB = parseUuid(safeRequest.getUserB(), "user_b");
            return AreFriendsResponse.newBuilder()
                    .setAreFriends(requireDirectContactService().areFriends(userA, userB))
                    .build();
        });
    }

    @Override
    public void canDirectMessage(
            CanDirectMessageRequest request,
            StreamObserver<DirectContactResponse> responseObserver
    ) {
        executeUnary(responseObserver, "Unexpected failure executing CanDirectMessage over gRPC", () -> {
            CanDirectMessageRequest safeRequest = requireRequest(request);
            return toResponse(requireDirectContactService().canDirectMessage(
                    parseUuid(safeRequest.getSenderId(), "sender_id"),
                    parseUuid(safeRequest.getTargetId(), "target_id")));
        });
    }

    @Override
    public void canDirectCall(CanDirectCallRequest request, StreamObserver<DirectContactResponse> responseObserver) {
        executeUnary(responseObserver, "Unexpected failure executing CanDirectCall over gRPC", () -> {
            CanDirectCallRequest safeRequest = requireRequest(request);
            return toResponse(requireDirectContactService().canDirectCall(
                    parseUuid(safeRequest.getCallerId(), "caller_id"),
                    parseUuid(safeRequest.getTargetId(), "target_id")));
        });
    }

    private static DirectContactResponse toResponse(DirectContactService.Decision decision) {
        return DirectContactResponse.newBuilder()
                .setAllowed(decision.allowed())
                .setBlocked(decision.blocked())
                .build();
    }

    private DirectContactService requireDirectContactService() {
        if (directContactService == null) {
            throw Status.UNIMPLEMENTED
                    .withDescription("DirectContactService is not configured")
                    .asRuntimeException();
        }
        return directContactService;
    }

    @Override
    public void notifyUsers(NotifyUsersRequest request, StreamObserver<NotifyResponse> responseObserver) {
        executeUnary(responseObserver, "Unexpected failure executing NotifyUsers over gRPC", () -> {
            NotifyUsersRequest safeRequest = requireRequest(request);
            NotificationService service = requireNotificationService();
            List<UUID> targetUserIds = parseUuidList(safeRequest.getUserIdsList(), "user_ids");
            if (targetUserIds.isEmpty()) {
                throw new IllegalArgumentException("user_ids must not be empty");
            }
            List<NotificationResponse> created = service.notifyUsers(
                    targetUserIds,
                    safeRequest.getTitle(),
                    safeRequest.getMessage(),
                    safeRequest.getNotificationType(),
                    safeRequest.getDataMap()
            );
            return NotifyResponse.newBuilder()
                    .setSuccess(true)
                    .setNotifiedCount(created.size())
                    .build();
        });
    }

    @Override
    public void notifyGroup(NotifyGroupRequest request, StreamObserver<NotifyResponse> responseObserver) {
        executeUnary(responseObserver, "Unexpected failure executing NotifyGroup over gRPC", () -> {
            NotifyGroupRequest safeRequest = requireRequest(request);
            NotificationService service = requireNotificationService();
            UUID groupId = parseUuid(safeRequest.getGroupId(), "group_id");
            List<UUID> excludeUserIds = parseUuidList(safeRequest.getExcludeUserIdsList(), "exclude_user_ids");
            List<NotificationResponse> created = service.notifyGroup(
                    groupId,
                    safeRequest.getTitle(),
                    safeRequest.getMessage(),
                    safeRequest.getNotificationType(),
                    excludeUserIds,
                    safeRequest.getDataMap()
            );
            return NotifyResponse.newBuilder()
                    .setSuccess(true)
                    .setNotifiedCount(created.size())
                    .build();
        });
    }

    @Override
    public void getGroupPermissions(
            GetGroupPermissionsRequest request,
            StreamObserver<GetGroupPermissionsResponse> responseObserver
    ) {
        executeUnary(responseObserver, "Unexpected failure executing GetGroupPermissions over gRPC", () -> {
            GetGroupPermissionsRequest safeRequest = requireRequest(request);
            UUID groupId = parseUuid(safeRequest.getGroupId(), "group_id");
            GroupPermissionsDto permissions;
            if (groupPermissionsService != null) {
                permissions = groupPermissionsService.getPermissionsInternal(groupId);
            } else {
                if (!groupRepository.existsById(groupId)) {
                    throw Status.NOT_FOUND
                            .withDescription("Group not found: " + groupId)
                            .asRuntimeException();
                }
                permissions = GroupPermissionsDto.defaultsFor(groupId);
            }
            return GetGroupPermissionsResponse.newBuilder()
                    .setGroupId(permissions.groupId().toString())
                    .setSendMessagesMode(permissions.sendMessagesMode().name())
                    .setEditInfoMode(permissions.editInfoMode().name())
                    .setInviteMembersMode(permissions.inviteMembersMode().name())
                    .setApproveNewMembers(permissions.approveNewMembers())
                    .setAllowMemberMedia(permissions.allowMemberMedia())
                    .setAllowMemberFiles(permissions.allowMemberFiles())
                    .setAllowMemberVoice(permissions.allowMemberVoice())
                    .setAllowMemberPolls(permissions.allowMemberPolls())
                    .setAllowMemberPins(permissions.allowMemberPins())
                    .setSlowModeSeconds(permissions.slowModeSeconds())
                    .build();
        });
    }

    @Override
    public void getChatMemberAccess(
            GetChatMemberAccessRequest request,
            StreamObserver<GetChatMemberAccessResponse> responseObserver
    ) {
        executeUnary(responseObserver, "Unexpected failure executing GetChatMemberAccess over gRPC", () -> {
            GetChatMemberAccessRequest safeRequest = requireRequest(request);
            UUID groupId = parseUuid(safeRequest.getGroupId(), "group_id");
            UUID userId = parseUuid(safeRequest.getUserId(), "user_id");

            GroupEntity group = groupRepository.findById(groupId)
                    .orElseThrow(() -> Status.NOT_FOUND
                            .withDescription("Group not found: " + groupId)
                            .asRuntimeException());

            GroupMemberEntity member = groupMemberRepository.findByGroupIdAndUserId(groupId, userId).orElse(null);
            if (member == null) {
                return GetChatMemberAccessResponse.newBuilder()
                        .setIsMember(false)
                        .build();
            }

            GroupPermissionsDto permissions = groupPermissionsService != null
                    ? groupPermissionsService.getPermissionsInternal(groupId)
                    : GroupPermissionsDto.defaultsFor(groupId);
            Instant now = Instant.now();
            boolean isOwner = group.getOwnerId().equals(userId) || member.getRole() == com.circleup.group.group.GroupRole.OWNER;
            boolean chatMuted = !isOwner && member.isChatMutedAt(now);
            String mutedUntil = (!isOwner && chatMuted && !member.isChatMutedForever() && member.getChatMutedUntil() != null)
                    ? member.getChatMutedUntil().toString()
                    : "";

            return GetChatMemberAccessResponse.newBuilder()
                    .setIsMember(true)
                    .setRole(member.getRole().name())
                    .setChatMuted(chatMuted)
                    .setMutedUntil(mutedUntil)
                    .setSendMessagesMode(permissions.sendMessagesMode().name())
                    .setAllowMemberMedia(permissions.allowMemberMedia())
                    .setAllowMemberFiles(permissions.allowMemberFiles())
                    .setAllowMemberVoice(permissions.allowMemberVoice())
                    .setAllowMemberPolls(permissions.allowMemberPolls())
                    .setAllowMemberPins(permissions.allowMemberPins())
                    .setSlowModeSeconds(permissions.slowModeSeconds())
                    .setFrozen(group.isFrozen())
                    .build();
        });
    }

    private NotificationService requireNotificationService() {
        if (notificationService == null) {
            throw Status.UNIMPLEMENTED
                    .withDescription("NotificationService is not configured")
                    .asRuntimeException();
        }
        return notificationService;
    }

    private static List<UUID> parseUuidList(List<String> rawIds, String fieldName) {
        if (rawIds == null || rawIds.isEmpty()) {
            return List.of();
        }
        List<UUID> parsed = new ArrayList<>(rawIds.size());
        for (String rawId : rawIds) {
            parsed.add(parseUuid(rawId, fieldName));
        }
        return parsed;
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
