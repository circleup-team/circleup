package com.circleup.group.permissions;

import com.circleup.group.group.GroupEntity;
import com.circleup.group.group.GroupMemberRepository;
import com.circleup.group.group.GroupRepository;
import com.circleup.group.rules.AuditLogEntity;
import com.circleup.group.rules.AuditLogRepository;
import io.grpc.Status;
import java.time.Clock;
import java.time.Instant;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Manages owner-controlled per-group permission rules (#1-#5, #10, #13).
 */
@Service
public class GroupPermissionsService {

    static final String ACTION_GROUP_PERMISSIONS_UPDATED = "GROUP_PERMISSIONS_UPDATED";
    static final String ENTITY_TYPE_GROUP_PERMISSIONS = "GROUP_PERMISSIONS";

    private final GroupPermissionsRepository permissionsRepository;
    private final GroupRepository groupRepository;
    private final GroupMemberRepository groupMemberRepository;
    private final AuditLogRepository auditLogRepository;
    private final GroupPermissionsCache cache;
    private final Clock clock;

    @Autowired
    public GroupPermissionsService(
            GroupPermissionsRepository permissionsRepository,
            GroupRepository groupRepository,
            GroupMemberRepository groupMemberRepository,
            AuditLogRepository auditLogRepository,
            GroupPermissionsCache cache
    ) {
        this(
                permissionsRepository,
                groupRepository,
                groupMemberRepository,
                auditLogRepository,
                cache,
                Clock.systemUTC()
        );
    }

    public GroupPermissionsService(
            GroupPermissionsRepository permissionsRepository,
            GroupRepository groupRepository,
            GroupMemberRepository groupMemberRepository,
            AuditLogRepository auditLogRepository,
            GroupPermissionsCache cache,
            Clock clock
    ) {
        this.permissionsRepository = Objects.requireNonNull(
                permissionsRepository,
                "permissionsRepository must not be null"
        );
        this.groupRepository = Objects.requireNonNull(groupRepository, "groupRepository must not be null");
        this.groupMemberRepository = Objects.requireNonNull(
                groupMemberRepository,
                "groupMemberRepository must not be null"
        );
        this.auditLogRepository = auditLogRepository;
        this.cache = cache;
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
    }

    /**
     * Reads current group permissions after verifying that {@code actorId} is a group member.
     */
    @Transactional(readOnly = true)
    public GroupPermissionsDto getPermissions(UUID groupId, UUID actorId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        Objects.requireNonNull(actorId, "actorId must not be null");

        if (groupRepository.findById(groupId).isEmpty()) {
            throw Status.NOT_FOUND
                    .withDescription("Group not found: " + groupId)
                    .asRuntimeException();
        }
        if (!groupMemberRepository.existsByGroupIdAndUserId(groupId, actorId)) {
            throw Status.PERMISSION_DENIED
                    .withDescription("Only group members can view group permissions")
                    .asRuntimeException();
        }
        return readOrDefault(groupId);
    }

    /**
     * Reads effective permissions for an existing group (used by GroupService and gRPC).
     */
    @Transactional(readOnly = true)
    public GroupPermissionsDto getPermissionsInternal(UUID groupId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        if (cache != null) {
            var cached = cache.get(groupId);
            if (cached.isPresent()) {
                return cached.get();
            }
        }
        if (!groupRepository.existsById(groupId)) {
            throw Status.NOT_FOUND
                    .withDescription("Group not found: " + groupId)
                    .asRuntimeException();
        }
        return readOrDefault(groupId);
    }

    /**
     * Batch-loads permissions for multiple groups without N+1 queries.
     */
    @Transactional(readOnly = true)
    public Map<UUID, GroupPermissionsDto> getPermissionsForGroups(Collection<UUID> groupIds) {
        if (groupIds == null || groupIds.isEmpty()) {
            return Map.of();
        }
        Map<UUID, GroupPermissionsDto> persisted = permissionsRepository.findAllById(groupIds).stream()
                .map(GroupPermissionsDto::from)
                .collect(Collectors.toMap(GroupPermissionsDto::groupId, Function.identity()));
        Map<UUID, GroupPermissionsDto> result = new LinkedHashMap<>();
        for (UUID groupId : groupIds) {
            if (groupId != null) {
                result.put(groupId, persisted.getOrDefault(groupId, GroupPermissionsDto.defaultsFor(groupId)));
            }
        }
        return Map.copyOf(result);
    }

    /**
     * Initializes default owner-only permission rows when a group is created.
     */
    @Transactional
    public GroupPermissionsDto initializeDefaults(UUID groupId, UUID ownerId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        Objects.requireNonNull(ownerId, "ownerId must not be null");
        Instant now = Instant.now(clock);
        GroupPermissionsEntity entity = permissionsRepository.findById(groupId)
                .orElseGet(() -> {
                    GroupPermissionsEntity created = new GroupPermissionsEntity(groupId, ownerId);
                    created.setCreatedAt(now);
                    created.setUpdatedAt(now);
                    return permissionsRepository.save(created);
                });
        GroupPermissionsDto dto = GroupPermissionsDto.from(entity);
        if (cache != null) {
            cache.put(dto);
        }
        return dto;
    }

    /**
     * Updates per-group rules. Strictly owner-only (#5); plain members and admins are rejected.
     */
    @Transactional
    public GroupPermissionsDto updatePermissions(
            UUID groupId,
            UpdateGroupPermissionsRequest request,
            UUID actorId
    ) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        Objects.requireNonNull(request, "request must not be null");
        Objects.requireNonNull(actorId, "actorId must not be null");

        if (!request.hasAnyChange()) {
            throw new IllegalArgumentException("At least one permission field must be provided");
        }
        if (request.slowModeSeconds() != null
                && !GroupPermissionsDto.ALLOWED_SLOW_MODE_SECONDS.contains(request.slowModeSeconds())) {
            throw new IllegalArgumentException(
                    "slowModeSeconds must be one of 0, 5, 15, 30, 60, 300"
            );
        }

        GroupEntity group = groupRepository.findById(groupId)
                .orElseThrow(() -> Status.NOT_FOUND
                        .withDescription("Group not found: " + groupId)
                        .asRuntimeException());
        if (group.isFrozen()) {
            throw Status.FAILED_PRECONDITION
                    .withDescription("Group is currently frozen: " + groupId)
                    .asRuntimeException();
        }
        if (!group.getOwnerId().equals(actorId)) {
            throw Status.PERMISSION_DENIED
                    .withDescription("Only the group owner can change group permissions")
                    .asRuntimeException();
        }

        Instant now = Instant.now(clock);
        GroupPermissionsEntity entity = permissionsRepository.findById(groupId)
                .orElseGet(() -> {
                    GroupPermissionsEntity created = new GroupPermissionsEntity(groupId, actorId);
                    created.setCreatedAt(now);
                    created.setUpdatedAt(now);
                    return created;
                });
        GroupPermissionsDto before = GroupPermissionsDto.from(entity);

        if (request.sendMessagesMode() != null) {
            entity.setSendMessagesMode(request.sendMessagesMode());
        }
        if (request.editInfoMode() != null) {
            entity.setEditInfoMode(request.editInfoMode());
        }
        if (request.inviteMembersMode() != null) {
            entity.setInviteMembersMode(request.inviteMembersMode());
        }
        if (request.approveNewMembers() != null) {
            entity.setApproveNewMembers(request.approveNewMembers());
        }
        if (request.allowMemberMedia() != null) {
            entity.setAllowMemberMedia(request.allowMemberMedia());
        }
        if (request.allowMemberFiles() != null) {
            entity.setAllowMemberFiles(request.allowMemberFiles());
        }
        if (request.allowMemberVoice() != null) {
            entity.setAllowMemberVoice(request.allowMemberVoice());
        }
        if (request.allowMemberPolls() != null) {
            entity.setAllowMemberPolls(request.allowMemberPolls());
        }
        if (request.allowMemberPins() != null) {
            entity.setAllowMemberPins(request.allowMemberPins());
        }
        if (request.slowModeSeconds() != null) {
            entity.setSlowModeSeconds(request.slowModeSeconds());
        }
        entity.setUpdatedBy(actorId);
        entity.setUpdatedAt(now);

        GroupPermissionsEntity saved = permissionsRepository.save(entity);
        GroupPermissionsDto after = GroupPermissionsDto.from(saved);

        if (auditLogRepository != null) {
            auditLogRepository.save(new AuditLogEntity(
                    actorId,
                    ACTION_GROUP_PERMISSIONS_UPDATED,
                    ENTITY_TYPE_GROUP_PERMISSIONS,
                    groupId,
                    toAuditMap(before),
                    toAuditMap(after)
            ));
        }

        if (cache != null) {
            cache.invalidate(groupId);
            cache.put(after);
        }
        return after;
    }

    private GroupPermissionsDto readOrDefault(UUID groupId) {
        if (cache != null) {
            var cached = cache.get(groupId);
            if (cached.isPresent()) {
                return cached.get();
            }
        }
        GroupPermissionsDto resolved = permissionsRepository.findById(groupId)
                .map(GroupPermissionsDto::from)
                .orElseGet(() -> GroupPermissionsDto.defaultsFor(groupId));
        if (cache != null) {
            cache.put(resolved);
        }
        return resolved;
    }

    private static Map<String, Object> toAuditMap(GroupPermissionsDto dto) {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("sendMessagesMode", dto.sendMessagesMode().name());
        map.put("editInfoMode", dto.editInfoMode().name());
        map.put("inviteMembersMode", dto.inviteMembersMode().name());
        map.put("approveNewMembers", dto.approveNewMembers());
        map.put("allowMemberMedia", dto.allowMemberMedia());
        map.put("allowMemberFiles", dto.allowMemberFiles());
        map.put("allowMemberVoice", dto.allowMemberVoice());
        map.put("allowMemberPolls", dto.allowMemberPolls());
        map.put("allowMemberPins", dto.allowMemberPins());
        map.put("slowModeSeconds", dto.slowModeSeconds());
        return map;
    }
}
