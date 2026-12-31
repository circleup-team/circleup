package com.circleup.group.group;

import com.circleup.group.cleanup.GroupCleanupClient;
import com.circleup.group.friends.FriendStore;
import com.circleup.group.grpc.GroupMemberCache;
import com.circleup.group.permissions.GroupAccessMode;
import com.circleup.group.permissions.GroupPermissionsDto;
import com.circleup.group.permissions.GroupPermissionsService;
import io.grpc.Status;
import java.net.URI;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Application service handling core group CRUD lifecycle (FR-GRP-01, FR-GRP-02).
 */
@Service
public class GroupService {

    private static final Pattern GROUP_AVATAR_PATH_PATTERN =
            Pattern.compile("^/api/v1/avatars/groups/([0-9a-fA-F-]{36})/([0-9a-fA-F-]{36})$");

    private final GroupRepository groupRepository;
    private final GroupMemberRepository groupMemberRepository;
    private final GroupMemberCache groupMemberCache;
    private final GroupCleanupClient groupCleanupClient;
    private final UserProfileLookup userProfileLookup;
    private final Clock clock;
    private GroupPermissionsService groupPermissionsService;
    private FriendStore friends;

    @Autowired
    public GroupService(
            GroupRepository groupRepository,
            GroupMemberRepository groupMemberRepository,
            GroupMemberCache groupMemberCache,
            GroupCleanupClient groupCleanupClient,
            UserProfileLookup userProfileLookup
    ) {
        this(
                groupRepository,
                groupMemberRepository,
                groupMemberCache,
                groupCleanupClient,
                userProfileLookup,
                Clock.systemUTC()
        );
    }

    public GroupService(GroupRepository groupRepository, GroupMemberRepository groupMemberRepository) {
        this(
                groupRepository,
                groupMemberRepository,
                null,
                GroupCleanupClient.NOOP,
                UserProfileLookup.NOOP,
                Clock.systemUTC()
        );
    }

    public GroupService(
            GroupRepository groupRepository,
            GroupMemberRepository groupMemberRepository,
            Clock clock
    ) {
        this(
                groupRepository,
                groupMemberRepository,
                null,
                GroupCleanupClient.NOOP,
                UserProfileLookup.NOOP,
                clock
        );
    }

    public GroupService(
            GroupRepository groupRepository,
            GroupMemberRepository groupMemberRepository,
            GroupMemberCache groupMemberCache,
            Clock clock
    ) {
        this(
                groupRepository,
                groupMemberRepository,
                groupMemberCache,
                GroupCleanupClient.NOOP,
                UserProfileLookup.NOOP,
                clock
        );
    }

    public GroupService(
            GroupRepository groupRepository,
            GroupMemberRepository groupMemberRepository,
            GroupMemberCache groupMemberCache,
            GroupCleanupClient groupCleanupClient,
            Clock clock
    ) {
        this(
                groupRepository,
                groupMemberRepository,
                groupMemberCache,
                groupCleanupClient,
                UserProfileLookup.NOOP,
                clock
        );
    }

    public GroupService(
            GroupRepository groupRepository,
            GroupMemberRepository groupMemberRepository,
            GroupMemberCache groupMemberCache,
            GroupCleanupClient groupCleanupClient,
            UserProfileLookup userProfileLookup,
            Clock clock
    ) {
        this.groupRepository = Objects.requireNonNull(groupRepository, "groupRepository must not be null");
        this.groupMemberRepository = Objects.requireNonNull(
                groupMemberRepository,
                "groupMemberRepository must not be null"
        );
        this.groupMemberCache = groupMemberCache;
        this.groupCleanupClient = Objects.requireNonNull(
                groupCleanupClient,
                "groupCleanupClient must not be null"
        );
        this.userProfileLookup = Objects.requireNonNull(
                userProfileLookup,
                "userProfileLookup must not be null"
        );
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
    }

    @Autowired(required = false)
    public void setGroupPermissionsService(GroupPermissionsService groupPermissionsService) {
        this.groupPermissionsService = groupPermissionsService;
    }

    /** Without it the contacts are only the people in the user's groups. */
    @Autowired(required = false)
    public void setFriends(FriendStore friends, @Value("${FEATURE_FRIENDS:true}") boolean friendsEnabled) {
        this.friends = friendsEnabled ? friends : null;
    }

    /**
     * Creates a new group and registers the creator as {@link GroupRole#OWNER} in
     * {@code group_members} within a single transaction.
     */
    @Transactional
    public GroupResponse createGroup(CreateGroupRequest request, UUID actorId) {
        Objects.requireNonNull(request, "request must not be null");
        Objects.requireNonNull(actorId, "actorId must not be null");
        String normalizedName = requireNonBlankName(request.name());

        Instant now = Instant.now(clock);
        GroupEntity group = new GroupEntity(normalizedName, actorId, request.description(), request.metadata());
        group.setCreatedAt(now);
        group.setUpdatedAt(now);
        GroupEntity savedGroup = groupRepository.save(group);

        GroupMemberEntity ownerMembership = new GroupMemberEntity(savedGroup.getId(), actorId, GroupRole.OWNER);
        ownerMembership.setJoinedAt(now);
        groupMemberRepository.save(ownerMembership);

        GroupPermissionsDto permissions = groupPermissionsService != null
                ? groupPermissionsService.initializeDefaults(savedGroup.getId(), actorId)
                : null;
        return GroupResponse.from(savedGroup, 1L, permissions);
    }

    /**
     * Lists groups that the given user belongs to, paginated, with member counts.
     */
    @Transactional(readOnly = true)
    public Page<GroupResponse> listGroups(UUID actorId, Pageable pageable) {
        return listGroups(actorId, null, pageable);
    }

    /**
     * Lists groups that the given user belongs to, optionally filtered by a case-insensitive
     * substring match against group name, paginated, with member counts.
     */
    @Transactional(readOnly = true)
    public Page<GroupResponse> listGroups(UUID actorId, String search, Pageable pageable) {
        Objects.requireNonNull(actorId, "actorId must not be null");
        Objects.requireNonNull(pageable, "pageable must not be null");

        Page<GroupEntity> page;
        if (search == null || search.isBlank()) {
            page = groupRepository.findAllByMemberUserId(actorId, pageable);
        } else {
            String trimmedSearch = search.trim();
            if (trimmedSearch.length() > 120) {
                throw new IllegalArgumentException("search must not exceed 120 characters");
            }
            page = groupRepository.findAllByMemberUserIdAndNameLike(
                    actorId,
                    toLikePattern(trimmedSearch),
                    pageable
            );
        }

        List<GroupEntity> groups = page.getContent();
        if (groups.isEmpty()) {
            return page.map(group -> GroupResponse.from(group, 0L));
        }

        List<UUID> groupIds = groups.stream().map(GroupEntity::getId).toList();
        Map<UUID, Long> countsByGroupId = groupMemberRepository.countMembersByGroupIds(groupIds).stream()
                .collect(Collectors.toMap(
                        GroupMemberRepository.GroupMemberCount::getGroupId,
                        GroupMemberRepository.GroupMemberCount::getMemberCount
                ));
        Map<UUID, GroupPermissionsDto> permissionsByGroupId = groupPermissionsService != null
                ? groupPermissionsService.getPermissionsForGroups(groupIds)
                : Map.of();

        return page.map(group -> GroupResponse.from(
                group,
                countsByGroupId.getOrDefault(group.getId(), 0L),
                permissionsByGroupId.get(group.getId())
        ));
    }

    private static String toLikePattern(String search) {
        String escaped = search.toLowerCase(Locale.ROOT)
                .replace("\\", "\\\\")
                .replace("%", "\\%")
                .replace("_", "\\_");
        return "%" + escaped + "%";
    }

    /**
     * Fetches group details and member count, throwing 404 ({@link Status#NOT_FOUND}) if absent.
     */
    @Transactional(readOnly = true)
    public GroupResponse getGroup(UUID groupId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        GroupEntity group = findGroupOrThrow(groupId);
        long memberCount = groupMemberRepository.countByGroupId(groupId);
        return toGroupResponse(group, memberCount);
    }

    /**
     * Lists members of a group after verifying that the group exists and {@code actorId} is a member.
     */
    @Transactional(readOnly = true)
    public List<GroupMemberResponse> listMembers(UUID groupId, UUID actorId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        Objects.requireNonNull(actorId, "actorId must not be null");

        findGroupOrThrow(groupId);
        if (!groupMemberRepository.existsByGroupIdAndUserId(groupId, actorId)) {
            throw Status.PERMISSION_DENIED
                    .withDescription("Only group members can view the member list")
                    .asRuntimeException();
        }
        List<GroupMemberEntity> members = groupMemberRepository.findByGroupId(groupId);
        if (members.isEmpty()) {
            return List.of();
        }
        List<UUID> memberIds = members.stream().map(GroupMemberEntity::getUserId).toList();
        Map<UUID, String> displayNames = resolveDisplayNamesSafely(memberIds);
        // No names means Auth Service did not answer, so it is not asked again.
        Map<UUID, String> avatarUrls = displayNames.isEmpty() ? Map.of() : userProfileLookup.findAvatarUrls(memberIds);
        return members.stream()
                .map(member -> GroupMemberResponse.from(
                        member, displayNames.get(member.getUserId()), avatarUrls.get(member.getUserId())))
                .toList();
    }

    /**
     * Lists distinct peers sharing at least one group with {@code actorId}, and friends who share none,
     * sorted alphabetically by resolved display name. Intentionally non-transactional so the DB connection closes before
     * calling Auth Service over gRPC.
     */
    public List<ContactResponse> listContacts(UUID actorId) {
        Objects.requireNonNull(actorId, "actorId must not be null");

        List<GroupMemberRepository.SharedGroupPeer> rows = groupMemberRepository.findSharedGroupPeers(actorId);
        Map<UUID, ContactAccumulator> byPeer = new LinkedHashMap<>();
        for (GroupMemberRepository.SharedGroupPeer row : rows) {
            UUID peerId = row.getUserId();
            if (peerId == null || peerId.equals(actorId)) {
                continue;
            }
            byPeer.computeIfAbsent(peerId, ignored -> new ContactAccumulator(row.getGroupId(), row.getGroupName()))
                    .addGroup(row.getGroupId());
        }
        if (friends != null) {
            friends.friendsOf(actorId)
                    .forEach(friend -> byPeer.putIfAbsent(friend.userId(), new ContactAccumulator(null, null)));
        }
        if (byPeer.isEmpty()) {
            return List.of();
        }

        Map<UUID, String> displayNames = resolveDisplayNamesSafely(new ArrayList<>(byPeer.keySet()));
        List<ContactResponse> contacts = new ArrayList<>(byPeer.size());
        byPeer.forEach((peerId, acc) -> {
            String rawName = displayNames.get(peerId);
            String displayName = (rawName == null || rawName.isBlank())
                    ? GroupMemberResponse.UNKNOWN_DISPLAY_NAME
                    : rawName.trim();
            contacts.add(new ContactResponse(
                    peerId,
                    displayName,
                    acc.groupIds.size(),
                    acc.primaryGroupId,
                    acc.primaryGroupName
            ));
        });

        contacts.sort(Comparator.comparing(ContactResponse::displayName, String.CASE_INSENSITIVE_ORDER)
                .thenComparing(ContactResponse::userId));
        return List.copyOf(contacts);
    }

    private static final class ContactAccumulator {
        private final UUID primaryGroupId;
        private final String primaryGroupName;
        private final Set<UUID> groupIds = new LinkedHashSet<>();

        private ContactAccumulator(UUID primaryGroupId, String primaryGroupName) {
            this.primaryGroupId = primaryGroupId;
            this.primaryGroupName = primaryGroupName;
            if (primaryGroupId != null) {
                this.groupIds.add(primaryGroupId);
            }
        }

        private void addGroup(UUID groupId) {
            this.groupIds.add(groupId);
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

    /**
     * Updates editable group fields after verifying permissions under {@code editInfoMode} (#2).
     */
    @Transactional
    public GroupResponse updateGroup(UUID groupId, UpdateGroupRequest request, UUID actorId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        Objects.requireNonNull(request, "request must not be null");
        Objects.requireNonNull(actorId, "actorId must not be null");

        if (request.name() == null && request.description() == null && request.metadata() == null) {
            throw new IllegalArgumentException("At least one editable field must be provided");
        }

        GroupEntity group = findGroupOrThrow(groupId);
        requireNotFrozen(group);
        requireCanEditGroupInfo(group, actorId, "update this group");

        if (request.name() != null) {
            group.setName(requireNonBlankName(request.name()));
        }
        if (request.description() != null) {
            group.setDescription(request.description());
        }
        if (request.metadata() != null) {
            group.setMetadata(request.metadata());
        }
        group.setUpdatedAt(Instant.now(clock));

        GroupEntity saved = groupRepository.save(group);
        long memberCount = groupMemberRepository.countByGroupId(groupId);
        return toGroupResponse(saved, memberCount);
    }

    /**
     * Sets or clears a group's profile photo URL after verifying permissions under
     * {@code editInfoMode} (#2).
     */
    @Transactional
    public GroupResponse updateGroupAvatar(UUID groupId, UpdateGroupAvatarRequest request, UUID actorId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        Objects.requireNonNull(actorId, "actorId must not be null");

        GroupEntity group = findGroupOrThrow(groupId);
        requireNotFrozen(group);
        requireCanEditGroupInfo(group, actorId, "change the group profile photo");

        String normalizedAvatarUrl = request == null ? null : normalizeGroupAvatarUrl(groupId, request.avatarUrl());
        group.setAvatarUrl(normalizedAvatarUrl);
        group.setUpdatedAt(Instant.now(clock));

        GroupEntity saved = groupRepository.save(group);
        long memberCount = groupMemberRepository.countByGroupId(groupId);
        return toGroupResponse(saved, memberCount);
    }

    private static String normalizeGroupAvatarUrl(UUID groupId, String rawAvatarUrl) {
        if (rawAvatarUrl == null || rawAvatarUrl.isBlank()) {
            return null;
        }
        String trimmed = rawAvatarUrl.trim();
        if (trimmed.length() > 512) {
            throw new IllegalArgumentException("avatarUrl must not exceed 512 characters");
        }
        URI uri;
        try {
            uri = URI.create(trimmed);
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException("Invalid group avatarUrl", ex);
        }
        if (uri.getScheme() != null) {
            String scheme = uri.getScheme().toLowerCase(Locale.ROOT);
            boolean isLoopbackHttp = "http".equals(scheme)
                    && ("localhost".equalsIgnoreCase(uri.getHost()) || "127.0.0.1".equals(uri.getHost()));
            if (!"https".equals(scheme) && !isLoopbackHttp) {
                throw new IllegalArgumentException("Group avatarUrl must use https or a relative CircleUp path");
            }
        }
        String path = uri.getPath();
        Matcher matcher = path == null ? null : GROUP_AVATAR_PATH_PATTERN.matcher(path);
        if (matcher == null || !matcher.matches()) {
            throw new IllegalArgumentException("Invalid group avatarUrl path");
        }
        UUID pathGroupId = UUID.fromString(matcher.group(1));
        UUID.fromString(matcher.group(2));
        if (!pathGroupId.equals(groupId)) {
            throw new IllegalArgumentException("avatarUrl does not belong to this group");
        }
        return trimmed;
    }

    /**
     * Deletes a group after verifying that {@code actorId} owns the group.
     */
    @Transactional
    public void deleteGroup(UUID groupId, UUID actorId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        Objects.requireNonNull(actorId, "actorId must not be null");

        GroupEntity group = findGroupOrThrow(groupId);
        requireOwner(group, actorId, "delete");
        groupRepository.delete(group);
        if (groupMemberCache != null) {
            groupMemberCache.invalidate(groupId);
        }
        groupCleanupClient.cleanupDeletedGroup(groupId);
    }

    /**
     * Removes a non-owner member from the group after verifying the actor is the group owner
     * and updates the Redis membership cache.
     */
    @Transactional
    public void removeMember(UUID groupId, UUID targetUserId, UUID actorId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        Objects.requireNonNull(targetUserId, "targetUserId must not be null");
        Objects.requireNonNull(actorId, "actorId must not be null");

        GroupEntity group = findGroupOrThrow(groupId);
        requireNotFrozen(group);
        requireOwner(group, actorId, "remove members from");

        if (group.getOwnerId().equals(targetUserId)) {
            throw Status.FAILED_PRECONDITION
                    .withDescription("Cannot remove the group owner; transfer ownership first")
                    .asRuntimeException();
        }

        GroupMemberEntity targetMembership = groupMemberRepository.findByGroupIdAndUserId(groupId, targetUserId)
                .orElseThrow(() -> Status.NOT_FOUND
                        .withDescription("Target user is not a member of group: " + groupId)
                        .asRuntimeException());

        if (targetMembership.getRole() == GroupRole.OWNER) {
            throw Status.FAILED_PRECONDITION
                    .withDescription("Cannot remove the group owner; transfer ownership first")
                    .asRuntimeException();
        }

        groupMemberRepository.delete(targetMembership);
        if (groupMemberCache != null) {
            groupMemberCache.removeMember(groupId, targetUserId);
        }
        groupCleanupClient.stopUserShares(groupId, targetUserId);
    }

    /**
     * Atomically transfers group ownership from the current owner to another existing group member
     * (FR-GRP-08), updating both membership roles and {@code groups.owner_id}.
     */
    @Transactional
    public GroupResponse transferOwnership(UUID groupId, UUID newOwnerId, UUID actorId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        Objects.requireNonNull(newOwnerId, "newOwnerId must not be null");
        Objects.requireNonNull(actorId, "actorId must not be null");

        GroupEntity group = findGroupOrThrow(groupId);
        requireNotFrozen(group);
        requireOwner(group, actorId, "transfer ownership of");

        if (newOwnerId.equals(actorId)) {
            throw Status.ABORTED
                    .withDescription("Target user is already the group owner")
                    .asRuntimeException();
        }

        GroupMemberEntity newOwnerMembership = groupMemberRepository.findByGroupIdAndUserId(groupId, newOwnerId)
                .orElseThrow(() -> Status.NOT_FOUND
                        .withDescription("Target user is not a member of group: " + groupId)
                        .asRuntimeException());

        groupMemberRepository.findByGroupIdAndUserId(groupId, actorId).ifPresent(currentOwnerMembership -> {
            currentOwnerMembership.setRole(GroupRole.MEMBER);
            groupMemberRepository.save(currentOwnerMembership);
        });

        newOwnerMembership.setRole(GroupRole.OWNER);
        groupMemberRepository.save(newOwnerMembership);

        group.setOwnerId(newOwnerId);
        group.setUpdatedAt(Instant.now(clock));
        GroupEntity savedGroup = groupRepository.save(group);

        long memberCount = groupMemberRepository.countByGroupId(groupId);
        return toGroupResponse(savedGroup, memberCount);
    }

    /**
     * Allows a non-owner member to leave the group (FR-GRP-09) and updates the Redis membership
     * cache, rejecting owner leave until ownership has been transferred.
     */
    @Transactional
    public void leaveGroup(UUID groupId, UUID actorId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        Objects.requireNonNull(actorId, "actorId must not be null");

        GroupEntity group = findGroupOrThrow(groupId);
        if (group.getOwnerId().equals(actorId)) {
            throw Status.FAILED_PRECONDITION
                    .withDescription("Group owner cannot leave the group; transfer ownership first")
                    .asRuntimeException();
        }

        GroupMemberEntity membership = groupMemberRepository.findByGroupIdAndUserId(groupId, actorId)
                .orElseThrow(() -> Status.NOT_FOUND
                        .withDescription("User is not a member of group: " + groupId)
                        .asRuntimeException());

        if (membership.getRole() == GroupRole.OWNER) {
            throw Status.FAILED_PRECONDITION
                    .withDescription("Group owner cannot leave the group; transfer ownership first")
                    .asRuntimeException();
        }

        groupMemberRepository.delete(membership);
        if (groupMemberCache != null) {
            groupMemberCache.removeMember(groupId, actorId);
        }
        groupCleanupClient.stopUserShares(groupId, actorId);
    }

    private GroupResponse toGroupResponse(GroupEntity group, long memberCount) {
        GroupPermissionsDto permissions = groupPermissionsService != null
                ? groupPermissionsService.getPermissionsInternal(group.getId())
                : null;
        return GroupResponse.from(group, memberCount, permissions);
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

    private void requireCanEditGroupInfo(GroupEntity group, UUID actorId, String action) {
        if (group.getOwnerId().equals(actorId)) {
            return;
        }
        GroupAccessMode mode = groupPermissionsService != null
                ? groupPermissionsService.getPermissionsInternal(group.getId()).editInfoMode()
                : GroupAccessMode.OWNER_ONLY;
        if (mode == GroupAccessMode.EVERYONE
                && groupMemberRepository.existsByGroupIdAndUserId(group.getId(), actorId)) {
            return;
        }
        String msg = mode == GroupAccessMode.EVERYONE
                ? "Only group members can " + action
                : "Only the group owner can " + action;
        throw Status.PERMISSION_DENIED.withDescription(msg).asRuntimeException();
    }

    private static void requireOwner(GroupEntity group, UUID actorId, String action) {
        if (!group.getOwnerId().equals(actorId)) {
            throw Status.PERMISSION_DENIED
                    .withDescription("Only the group owner can " + action + " this group")
                    .asRuntimeException();
        }
    }

    private static String requireNonBlankName(String name) {
        if (name == null || name.isBlank()) {
            throw new IllegalArgumentException("name must not be blank");
        }
        return name.trim();
    }
}
