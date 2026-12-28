package com.circleup.group.moderation;

import com.circleup.group.cleanup.GroupCleanupClient;
import com.circleup.group.group.GroupEntity;
import com.circleup.group.group.GroupMemberEntity;
import com.circleup.group.group.GroupMemberRepository;
import com.circleup.group.group.GroupMemberResponse;
import com.circleup.group.group.GroupRepository;
import com.circleup.group.group.GroupRole;
import com.circleup.group.group.UserProfileLookup;
import com.circleup.group.grpc.GroupMemberCache;
import com.circleup.group.invites.InviteRepository;
import com.circleup.group.invites.InviteStatus;
import com.circleup.group.rules.AuditLogEntity;
import com.circleup.group.rules.AuditLogRepository;
import com.circleup.group.rules.RulesService;
import io.grpc.Status;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Owner-only group moderation operations: bans (#9), join-request approvals (#4), and per-member
 * chat mutes (#7).
 */
@Service
public class GroupModerationService {

    private static final int MIN_MUTE_SECONDS = 60;
    private static final int MAX_MUTE_SECONDS = 365 * 24 * 3600;

    private final GroupRepository groupRepository;
    private final GroupMemberRepository groupMemberRepository;
    private final GroupBanRepository groupBanRepository;
    private final GroupJoinRequestRepository joinRequestRepository;
    private final InviteRepository inviteRepository;
    private final RulesService rulesService;
    private final GroupMemberCache groupMemberCache;
    private final GroupCleanupClient groupCleanupClient;
    private final UserProfileLookup userProfileLookup;
    private final AuditLogRepository auditLogRepository;
    private final Clock clock;

    @Autowired
    public GroupModerationService(
            GroupRepository groupRepository,
            GroupMemberRepository groupMemberRepository,
            GroupBanRepository groupBanRepository,
            GroupJoinRequestRepository joinRequestRepository,
            InviteRepository inviteRepository,
            RulesService rulesService,
            GroupMemberCache groupMemberCache,
            GroupCleanupClient groupCleanupClient,
            UserProfileLookup userProfileLookup,
            AuditLogRepository auditLogRepository
    ) {
        this(
                groupRepository,
                groupMemberRepository,
                groupBanRepository,
                joinRequestRepository,
                inviteRepository,
                rulesService,
                groupMemberCache,
                groupCleanupClient,
                userProfileLookup,
                auditLogRepository,
                Clock.systemUTC()
        );
    }

    public GroupModerationService(
            GroupRepository groupRepository,
            GroupMemberRepository groupMemberRepository,
            GroupBanRepository groupBanRepository,
            GroupJoinRequestRepository joinRequestRepository,
            InviteRepository inviteRepository,
            RulesService rulesService,
            GroupMemberCache groupMemberCache,
            GroupCleanupClient groupCleanupClient,
            UserProfileLookup userProfileLookup,
            AuditLogRepository auditLogRepository,
            Clock clock
    ) {
        this.groupRepository = Objects.requireNonNull(groupRepository, "groupRepository must not be null");
        this.groupMemberRepository = Objects.requireNonNull(groupMemberRepository, "groupMemberRepository must not be null");
        this.groupBanRepository = Objects.requireNonNull(groupBanRepository, "groupBanRepository must not be null");
        this.joinRequestRepository = Objects.requireNonNull(joinRequestRepository, "joinRequestRepository must not be null");
        this.inviteRepository = inviteRepository;
        this.rulesService = rulesService;
        this.groupMemberCache = groupMemberCache;
        this.groupCleanupClient = Objects.requireNonNull(groupCleanupClient, "groupCleanupClient must not be null");
        this.userProfileLookup = Objects.requireNonNull(userProfileLookup, "userProfileLookup must not be null");
        this.auditLogRepository = auditLogRepository;
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
    }

    @Transactional(readOnly = true)
    public List<GroupBanDto> listBans(UUID groupId, UUID actorId) {
        GroupEntity group = findGroupOrThrow(groupId);
        requireOwner(group, actorId, "view banned members");

        List<GroupBanEntity> bans = groupBanRepository.findByGroupIdOrderByCreatedAtDesc(groupId);
        if (bans.isEmpty()) {
            return List.of();
        }
        List<UUID> userIds = bans.stream().map(GroupBanEntity::getUserId).toList();
        Map<UUID, String> names = resolveDisplayNamesSafely(userIds);
        Map<UUID, String> avatars = names.isEmpty() ? Map.of() : resolveAvatarUrlsSafely(userIds);
        return bans.stream()
                .map(ban -> new GroupBanDto(
                        ban.getGroupId(),
                        ban.getUserId(),
                        ban.getBannedBy(),
                        ban.getReason(),
                        ban.getCreatedAt(),
                        cleanDisplayName(names.get(ban.getUserId())),
                        avatars.get(ban.getUserId())
                ))
                .toList();
    }

    @Transactional
    public GroupBanDto banMember(UUID groupId, UUID targetUserId, String reason, UUID actorId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        Objects.requireNonNull(targetUserId, "targetUserId must not be null");
        Objects.requireNonNull(actorId, "actorId must not be null");

        GroupEntity group = findGroupOrThrow(groupId);
        requireNotFrozen(group);
        requireOwner(group, actorId, "ban members");
        if (group.getOwnerId().equals(targetUserId)) {
            throw Status.FAILED_PRECONDITION
                    .withDescription("Cannot ban the group owner")
                    .asRuntimeException();
        }

        String normalizedReason = (reason == null || reason.isBlank()) ? null : reason.trim();
        Instant now = Instant.now(clock);
        GroupBanEntity ban = groupBanRepository.findById(new GroupBanId(groupId, targetUserId))
                .orElseGet(() -> groupBanRepository.save(
                        new GroupBanEntity(groupId, targetUserId, actorId, normalizedReason, now)
                ));

        groupMemberRepository.findByGroupIdAndUserId(groupId, targetUserId).ifPresent(member -> {
            groupMemberRepository.delete(member);
            if (groupMemberCache != null) {
                groupMemberCache.removeMember(groupId, targetUserId);
            }
            groupCleanupClient.stopUserShares(groupId, targetUserId);
        });

        joinRequestRepository.findByGroupIdAndUserIdAndStatus(groupId, targetUserId, GroupJoinRequestStatus.PENDING)
                .ifPresent(pending -> {
                    pending.setStatus(GroupJoinRequestStatus.REJECTED);
                    pending.setReviewedBy(actorId);
                    pending.setReviewedAt(now);
                    joinRequestRepository.save(pending);
                });

        recordAudit(actorId, "GROUP_MEMBER_BANNED", "GROUP_BAN", groupId, Map.of("targetUserId", targetUserId.toString()));

        Map<UUID, String> names = resolveDisplayNamesSafely(List.of(targetUserId));
        Map<UUID, String> avatars = names.isEmpty() ? Map.of() : resolveAvatarUrlsSafely(List.of(targetUserId));
        return new GroupBanDto(
                ban.getGroupId(),
                ban.getUserId(),
                ban.getBannedBy(),
                ban.getReason(),
                ban.getCreatedAt(),
                cleanDisplayName(names.get(targetUserId)),
                avatars.get(targetUserId)
        );
    }

    @Transactional
    public void unbanMember(UUID groupId, UUID targetUserId, UUID actorId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        Objects.requireNonNull(targetUserId, "targetUserId must not be null");
        Objects.requireNonNull(actorId, "actorId must not be null");

        GroupEntity group = findGroupOrThrow(groupId);
        requireNotFrozen(group);
        requireOwner(group, actorId, "unban members");

        groupBanRepository.findById(new GroupBanId(groupId, targetUserId)).ifPresent(ban -> {
            groupBanRepository.delete(ban);
            recordAudit(actorId, "GROUP_MEMBER_UNBANNED", "GROUP_BAN", groupId,
                    Map.of("targetUserId", targetUserId.toString()));
        });
    }

    @Transactional(readOnly = true)
    public List<GroupJoinRequestDto> listJoinRequests(UUID groupId, UUID actorId) {
        GroupEntity group = findGroupOrThrow(groupId);
        requireOwner(group, actorId, "view join requests");

        List<GroupJoinRequestEntity> requests = joinRequestRepository
                .findByGroupIdAndStatusOrderByCreatedAtAsc(groupId, GroupJoinRequestStatus.PENDING);
        if (requests.isEmpty()) {
            return List.of();
        }
        List<UUID> userIds = requests.stream().map(GroupJoinRequestEntity::getUserId).toList();
        Map<UUID, String> names = resolveDisplayNamesSafely(userIds);
        Map<UUID, String> avatars = names.isEmpty() ? Map.of() : resolveAvatarUrlsSafely(userIds);
        return requests.stream()
                .map(req -> new GroupJoinRequestDto(
                        req.getId(),
                        req.getGroupId(),
                        req.getUserId(),
                        req.getInviteId(),
                        req.getStatus(),
                        req.getCreatedAt(),
                        cleanDisplayName(names.get(req.getUserId())),
                        avatars.get(req.getUserId())
                ))
                .toList();
    }

    @Transactional
    public GroupJoinRequestDto approveJoinRequest(UUID groupId, UUID requestId, UUID actorId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        Objects.requireNonNull(requestId, "requestId must not be null");
        Objects.requireNonNull(actorId, "actorId must not be null");

        GroupEntity group = findGroupOrThrow(groupId);
        requireNotFrozen(group);
        requireOwner(group, actorId, "approve join requests");

        GroupJoinRequestEntity request = joinRequestRepository.findByIdAndGroupId(requestId, groupId)
                .orElseThrow(() -> Status.NOT_FOUND
                        .withDescription("Join request not found: " + requestId)
                        .asRuntimeException());
        if (request.getStatus() != GroupJoinRequestStatus.PENDING) {
            throw Status.FAILED_PRECONDITION
                    .withDescription("Join request has already been " + request.getStatus())
                    .asRuntimeException();
        }

        UUID userId = request.getUserId();
        if (groupBanRepository.existsByGroupIdAndUserId(groupId, userId)) {
            throw Status.PERMISSION_DENIED
                    .withDescription("Cannot approve a user banned from this group")
                    .asRuntimeException();
        }
        if (groupMemberRepository.existsByGroupIdAndUserId(groupId, userId)) {
            throw Status.ALREADY_EXISTS
                    .withDescription("User is already a member of this group")
                    .asRuntimeException();
        }

        if (rulesService != null) {
            String orgId = metadataString(group.getMetadata(), "orgId");
            String regionId = metadataString(group.getMetadata(), "region");
            RulesService.GroupJoinRules joinRules = rulesService.getEffectiveJoinRules(orgId, regionId);
            if (groupMemberRepository.countByGroupId(groupId) >= joinRules.maxGroupSize()) {
                throw Status.FAILED_PRECONDITION
                        .withDescription("Group has reached maximum size of " + joinRules.maxGroupSize())
                        .asRuntimeException();
            }
            if (groupMemberRepository.countByUserId(userId) >= joinRules.maxGroupsPerUser()) {
                throw Status.FAILED_PRECONDITION
                        .withDescription("User has reached maximum group limit of " + joinRules.maxGroupsPerUser())
                        .asRuntimeException();
            }
        }

        Instant now = Instant.now(clock);
        GroupMemberEntity member = new GroupMemberEntity(groupId, userId, GroupRole.MEMBER);
        member.setJoinedAt(now);
        groupMemberRepository.save(member);
        if (groupMemberCache != null) {
            groupMemberCache.addMember(groupId, userId);
        }

        request.setStatus(GroupJoinRequestStatus.APPROVED);
        request.setReviewedBy(actorId);
        request.setReviewedAt(now);
        GroupJoinRequestEntity saved = joinRequestRepository.save(request);

        if (request.getInviteId() != null && inviteRepository != null) {
            inviteRepository.findById(request.getInviteId()).ifPresent(invite -> {
                if (!invite.isLink() && invite.getStatus() == InviteStatus.PENDING) {
                    invite.setInviteeUserId(userId);
                    invite.setStatus(InviteStatus.ACCEPTED);
                    inviteRepository.save(invite);
                }
            });
        }

        recordAudit(actorId, "GROUP_JOIN_APPROVED", "GROUP_JOIN_REQUEST", requestId,
                Map.of("groupId", groupId.toString(), "userId", userId.toString()));

        Map<UUID, String> names = resolveDisplayNamesSafely(List.of(userId));
        Map<UUID, String> avatars = names.isEmpty() ? Map.of() : resolveAvatarUrlsSafely(List.of(userId));
        return new GroupJoinRequestDto(
                saved.getId(),
                saved.getGroupId(),
                saved.getUserId(),
                saved.getInviteId(),
                saved.getStatus(),
                saved.getCreatedAt(),
                cleanDisplayName(names.get(userId)),
                avatars.get(userId)
        );
    }

    @Transactional
    public GroupJoinRequestDto rejectJoinRequest(UUID groupId, UUID requestId, UUID actorId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        Objects.requireNonNull(requestId, "requestId must not be null");
        Objects.requireNonNull(actorId, "actorId must not be null");

        GroupEntity group = findGroupOrThrow(groupId);
        requireNotFrozen(group);
        requireOwner(group, actorId, "reject join requests");

        GroupJoinRequestEntity request = joinRequestRepository.findByIdAndGroupId(requestId, groupId)
                .orElseThrow(() -> Status.NOT_FOUND
                        .withDescription("Join request not found: " + requestId)
                        .asRuntimeException());
        if (request.getStatus() != GroupJoinRequestStatus.PENDING) {
            throw Status.FAILED_PRECONDITION
                    .withDescription("Join request has already been " + request.getStatus())
                    .asRuntimeException();
        }

        Instant now = Instant.now(clock);
        request.setStatus(GroupJoinRequestStatus.REJECTED);
        request.setReviewedBy(actorId);
        request.setReviewedAt(now);
        GroupJoinRequestEntity saved = joinRequestRepository.save(request);

        if (request.getInviteId() != null && inviteRepository != null) {
            inviteRepository.findById(request.getInviteId()).ifPresent(invite -> {
                if (!invite.isLink() && invite.getStatus() == InviteStatus.PENDING) {
                    invite.setStatus(InviteStatus.DECLINED);
                    inviteRepository.save(invite);
                }
            });
        }

        recordAudit(actorId, "GROUP_JOIN_REJECTED", "GROUP_JOIN_REQUEST", requestId,
                Map.of("groupId", groupId.toString(), "userId", request.getUserId().toString()));

        Map<UUID, String> names = resolveDisplayNamesSafely(List.of(request.getUserId()));
        Map<UUID, String> avatars = names.isEmpty() ? Map.of() : resolveAvatarUrlsSafely(List.of(request.getUserId()));
        return new GroupJoinRequestDto(
                saved.getId(),
                saved.getGroupId(),
                saved.getUserId(),
                saved.getInviteId(),
                saved.getStatus(),
                saved.getCreatedAt(),
                cleanDisplayName(names.get(request.getUserId())),
                avatars.get(request.getUserId())
        );
    }

    @Transactional
    public GroupMemberResponse muteMember(UUID groupId, UUID targetUserId, MuteMemberRequest request, UUID actorId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        Objects.requireNonNull(targetUserId, "targetUserId must not be null");
        Objects.requireNonNull(actorId, "actorId must not be null");

        GroupEntity group = findGroupOrThrow(groupId);
        requireNotFrozen(group);
        requireOwner(group, actorId, "mute members");
        if (group.getOwnerId().equals(targetUserId)) {
            throw Status.FAILED_PRECONDITION
                    .withDescription("Cannot mute the group owner")
                    .asRuntimeException();
        }

        boolean permanent = request != null && Boolean.TRUE.equals(request.permanent());
        Integer durationSeconds = request == null ? null : request.durationSeconds();
        if (!permanent && (durationSeconds == null || durationSeconds < MIN_MUTE_SECONDS || durationSeconds > MAX_MUTE_SECONDS)) {
            throw new IllegalArgumentException(
                    "Specify permanent=true or durationSeconds between " + MIN_MUTE_SECONDS + " and " + MAX_MUTE_SECONDS
            );
        }

        GroupMemberEntity member = groupMemberRepository.findByGroupIdAndUserId(groupId, targetUserId)
                .orElseThrow(() -> Status.NOT_FOUND
                        .withDescription("Target user is not a member of group: " + groupId)
                        .asRuntimeException());

        Instant now = Instant.now(clock);
        member.setChatMutedForever(permanent);
        member.setChatMutedUntil(permanent ? null : now.plusSeconds(durationSeconds));
        member.setChatMutedBy(actorId);
        GroupMemberEntity saved = groupMemberRepository.save(member);

        recordAudit(actorId, "GROUP_MEMBER_MUTED", "GROUP_MEMBER", groupId,
                Map.of("targetUserId", targetUserId.toString(), "permanent", permanent));

        Map<UUID, String> names = resolveDisplayNamesSafely(List.of(targetUserId));
        Map<UUID, String> avatars = names.isEmpty() ? Map.of() : resolveAvatarUrlsSafely(List.of(targetUserId));
        return GroupMemberResponse.from(saved, names.get(targetUserId), avatars.get(targetUserId), now);
    }

    @Transactional
    public void unmuteMember(UUID groupId, UUID targetUserId, UUID actorId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        Objects.requireNonNull(targetUserId, "targetUserId must not be null");
        Objects.requireNonNull(actorId, "actorId must not be null");

        GroupEntity group = findGroupOrThrow(groupId);
        requireNotFrozen(group);
        requireOwner(group, actorId, "unmute members");

        GroupMemberEntity member = groupMemberRepository.findByGroupIdAndUserId(groupId, targetUserId)
                .orElseThrow(() -> Status.NOT_FOUND
                        .withDescription("Target user is not a member of group: " + groupId)
                        .asRuntimeException());

        member.setChatMutedForever(false);
        member.setChatMutedUntil(null);
        member.setChatMutedBy(null);
        groupMemberRepository.save(member);

        recordAudit(actorId, "GROUP_MEMBER_UNMUTED", "GROUP_MEMBER", groupId,
                Map.of("targetUserId", targetUserId.toString()));
    }

    private GroupEntity findGroupOrThrow(UUID groupId) {
        return groupRepository.findById(groupId)
                .orElseThrow(() -> Status.NOT_FOUND
                        .withDescription("Group not found: " + groupId)
                        .asRuntimeException());
    }

    private static void requireNotFrozen(GroupEntity group) {
        if (group.isFrozen()) {
            throw Status.FAILED_PRECONDITION
                    .withDescription("Group is currently frozen: " + group.getId())
                    .asRuntimeException();
        }
    }

    private static void requireOwner(GroupEntity group, UUID actorId, String action) {
        if (!group.getOwnerId().equals(actorId)) {
            throw Status.PERMISSION_DENIED
                    .withDescription("Only the group owner can " + action)
                    .asRuntimeException();
        }
    }

    private Map<UUID, String> resolveDisplayNamesSafely(List<UUID> userIds) {
        try {
            Map<UUID, String> resolved = userProfileLookup.findDisplayNames(userIds);
            return resolved != null ? resolved : Map.of();
        } catch (RuntimeException ex) {
            return Map.of();
        }
    }

    private Map<UUID, String> resolveAvatarUrlsSafely(List<UUID> userIds) {
        try {
            Map<UUID, String> resolved = userProfileLookup.findAvatarUrls(userIds);
            return resolved != null ? resolved : Map.of();
        } catch (RuntimeException ex) {
            return Map.of();
        }
    }

    private static String cleanDisplayName(String raw) {
        return (raw == null || raw.isBlank()) ? GroupMemberResponse.UNKNOWN_DISPLAY_NAME : raw.trim();
    }

    private void recordAudit(
            UUID actorId,
            String action,
            String entityType,
            UUID entityId,
            Map<String, Object> afterState
    ) {
        if (auditLogRepository != null) {
            auditLogRepository.save(new AuditLogEntity(actorId, action, entityType, entityId, Map.of(), afterState));
        }
    }

    private static String metadataString(Map<String, Object> metadata, String key) {
        if (metadata == null) {
            return null;
        }
        Object raw = metadata.get(key);
        if (raw == null) {
            return null;
        }
        String str = raw.toString().trim();
        return str.isEmpty() ? null : str;
    }
}
