package com.circleup.group.group;

import com.circleup.group.grpc.GroupMemberCache;
import io.grpc.Status;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Application service handling core group CRUD lifecycle (FR-GRP-01, FR-GRP-02).
 */
@Service
public class GroupService {

    private final GroupRepository groupRepository;
    private final GroupMemberRepository groupMemberRepository;
    private final GroupMemberCache groupMemberCache;
    private final Clock clock;

    @Autowired
    public GroupService(
            GroupRepository groupRepository,
            GroupMemberRepository groupMemberRepository,
            GroupMemberCache groupMemberCache
    ) {
        this(groupRepository, groupMemberRepository, groupMemberCache, Clock.systemUTC());
    }

    public GroupService(GroupRepository groupRepository, GroupMemberRepository groupMemberRepository) {
        this(groupRepository, groupMemberRepository, null, Clock.systemUTC());
    }

    public GroupService(
            GroupRepository groupRepository,
            GroupMemberRepository groupMemberRepository,
            Clock clock
    ) {
        this(groupRepository, groupMemberRepository, null, clock);
    }

    GroupService(
            GroupRepository groupRepository,
            GroupMemberRepository groupMemberRepository,
            GroupMemberCache groupMemberCache,
            Clock clock
    ) {
        this.groupRepository = Objects.requireNonNull(groupRepository, "groupRepository must not be null");
        this.groupMemberRepository = Objects.requireNonNull(
                groupMemberRepository,
                "groupMemberRepository must not be null"
        );
        this.groupMemberCache = groupMemberCache;
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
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

        return GroupResponse.from(savedGroup, 1L);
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

        return page.map(group -> GroupResponse.from(group, countsByGroupId.getOrDefault(group.getId(), 0L)));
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
        return GroupResponse.from(group, memberCount);
    }

    /**
     * Updates editable group fields after verifying that {@code actorId} owns the group.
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
        requireOwner(group, actorId, "update");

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
        return GroupResponse.from(saved, memberCount);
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
    }

    private GroupEntity findGroupOrThrow(UUID groupId) {
        return groupRepository.findById(groupId)
                .orElseThrow(() -> Status.NOT_FOUND
                        .withDescription("Group not found: " + groupId)
                        .asRuntimeException());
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
