package com.circleup.group.admin;

import com.circleup.group.cleanup.GroupCleanupClient;
import com.circleup.group.group.GroupEntity;
import com.circleup.group.group.GroupMemberRepository;
import com.circleup.group.group.GroupRepository;
import com.circleup.group.grpc.GroupMemberCache;
import com.circleup.group.reports.ReportRepository;
import com.circleup.group.reports.ReportStatus;
import com.circleup.group.rules.AuditLogEntity;
import com.circleup.group.rules.AuditLogRepository;
import io.grpc.Status;
import java.time.Clock;
import java.time.Instant;
import java.util.LinkedHashMap;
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
 * Application service for administrative inspection, search, freeze/unfreeze, and deletion of
 * groups (FR-GRP-12).
 */
@Service
public class AdminGroupService {

    static final String ENTITY_TYPE_GROUP = "GROUP";
    static final String ACTION_GROUP_FROZEN = "GROUP_FROZEN";
    static final String ACTION_GROUP_UNFROZEN = "GROUP_UNFROZEN";
    static final String ACTION_GROUP_DELETED = "GROUP_DELETED_BY_ADMIN";
    static final String DEFAULT_FREEZE_REASON = "Frozen by administrator";
    private static final int MAX_SEARCH_LENGTH = 120;

    private final GroupRepository groupRepository;
    private final GroupMemberRepository groupMemberRepository;
    private final ReportRepository reportRepository;
    private final AuditLogRepository auditLogRepository;
    private final GroupMemberCache groupMemberCache;
    private final GroupCleanupClient groupCleanupClient;
    private final Clock clock;

    @Autowired
    public AdminGroupService(
            GroupRepository groupRepository,
            GroupMemberRepository groupMemberRepository,
            ReportRepository reportRepository,
            AuditLogRepository auditLogRepository,
            GroupMemberCache groupMemberCache,
            GroupCleanupClient groupCleanupClient
    ) {
        this(
                groupRepository,
                groupMemberRepository,
                reportRepository,
                auditLogRepository,
                groupMemberCache,
                groupCleanupClient,
                Clock.systemUTC()
        );
    }

    public AdminGroupService(
            GroupRepository groupRepository,
            GroupMemberRepository groupMemberRepository,
            ReportRepository reportRepository,
            AuditLogRepository auditLogRepository,
            GroupMemberCache groupMemberCache,
            GroupCleanupClient groupCleanupClient,
            Clock clock
    ) {
        this.groupRepository = Objects.requireNonNull(groupRepository, "groupRepository must not be null");
        this.groupMemberRepository = Objects.requireNonNull(
                groupMemberRepository,
                "groupMemberRepository must not be null"
        );
        this.reportRepository = Objects.requireNonNull(reportRepository, "reportRepository must not be null");
        this.auditLogRepository = Objects.requireNonNull(auditLogRepository, "auditLogRepository must not be null");
        this.groupMemberCache = groupMemberCache;
        this.groupCleanupClient = Objects.requireNonNull(
                groupCleanupClient,
                "groupCleanupClient must not be null"
        );
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
    }

    /**
     * Lists and searches all groups with optional name substring and freeze-state filters.
     */
    @Transactional(readOnly = true)
    public Page<AdminGroupResponse> listGroups(String search, Boolean frozen, Pageable pageable) {
        Objects.requireNonNull(pageable, "pageable must not be null");

        String trimmedSearch = normalizeSearch(search);
        Page<GroupEntity> page;
        if (trimmedSearch != null && frozen != null) {
            page = groupRepository.searchAllByFrozenAndNameLike(frozen, toLikePattern(trimmedSearch), pageable);
        } else if (trimmedSearch != null) {
            page = groupRepository.searchAllByNameLike(toLikePattern(trimmedSearch), pageable);
        } else if (frozen != null) {
            page = groupRepository.findAllByFrozen(frozen, pageable);
        } else {
            page = groupRepository.findAll(pageable);
        }

        List<GroupEntity> groups = page.getContent();
        if (groups.isEmpty()) {
            return page.map(group -> AdminGroupResponse.from(group, 0L, 0L));
        }

        List<UUID> groupIds = groups.stream().map(GroupEntity::getId).toList();
        Map<UUID, Long> memberCounts = groupMemberRepository.countMembersByGroupIds(groupIds).stream()
                .collect(Collectors.toMap(
                        GroupMemberRepository.GroupMemberCount::getGroupId,
                        GroupMemberRepository.GroupMemberCount::getMemberCount
                ));
        Map<UUID, Long> openReportCounts = reportRepository.countByGroupIdsAndStatus(groupIds, ReportStatus.OPEN)
                .stream()
                .collect(Collectors.toMap(
                        ReportRepository.GroupReportCount::getGroupId,
                        ReportRepository.GroupReportCount::getReportCount
                ));

        return page.map(group -> AdminGroupResponse.from(
                group,
                memberCounts.getOrDefault(group.getId(), 0L),
                openReportCounts.getOrDefault(group.getId(), 0L)
        ));
    }

    /**
     * Inspects a single group including member count and open report count.
     */
    @Transactional(readOnly = true)
    public AdminGroupResponse getGroup(UUID groupId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        GroupEntity group = findGroupOrThrow(groupId);
        long memberCount = groupMemberRepository.countByGroupId(groupId);
        long openReportCount = reportRepository.countByGroupIdAndStatus(groupId, ReportStatus.OPEN);
        return AdminGroupResponse.from(group, memberCount, openReportCount);
    }

    /**
     * Freezes a group so non-admin edits, invites, and membership transfers are blocked.
     */
    @Transactional
    public AdminGroupResponse freezeGroup(UUID groupId, String reason, UUID adminId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        Objects.requireNonNull(adminId, "adminId must not be null");

        GroupEntity group = findGroupOrThrow(groupId);
        if (group.isFrozen()) {
            throw Status.ABORTED
                    .withDescription("Group is already frozen: " + groupId)
                    .asRuntimeException();
        }

        Map<String, Object> beforeState = Map.of("frozen", false);
        Instant now = Instant.now(clock);
        String resolvedReason = (reason == null || reason.isBlank()) ? DEFAULT_FREEZE_REASON : reason.trim();

        group.setFrozen(true);
        group.setFrozenAt(now);
        group.setFrozenReason(resolvedReason);
        group.setUpdatedAt(now);
        GroupEntity saved = groupRepository.save(group);

        Map<String, Object> afterState = new LinkedHashMap<>();
        afterState.put("frozen", true);
        afterState.put("frozenReason", resolvedReason);
        auditLogRepository.save(new AuditLogEntity(
                adminId,
                ACTION_GROUP_FROZEN,
                ENTITY_TYPE_GROUP,
                saved.getId(),
                beforeState,
                Map.copyOf(afterState)
        ));

        long memberCount = groupMemberRepository.countByGroupId(groupId);
        long openReportCount = reportRepository.countByGroupIdAndStatus(groupId, ReportStatus.OPEN);
        return AdminGroupResponse.from(saved, memberCount, openReportCount);
    }

    /**
     * Unfreezes a previously frozen group.
     */
    @Transactional
    public AdminGroupResponse unfreezeGroup(UUID groupId, UUID adminId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        Objects.requireNonNull(adminId, "adminId must not be null");

        GroupEntity group = findGroupOrThrow(groupId);
        if (!group.isFrozen()) {
            throw Status.ABORTED
                    .withDescription("Group is not frozen: " + groupId)
                    .asRuntimeException();
        }

        Map<String, Object> beforeState = new LinkedHashMap<>();
        beforeState.put("frozen", true);
        if (group.getFrozenReason() != null) {
            beforeState.put("frozenReason", group.getFrozenReason());
        }

        Instant now = Instant.now(clock);
        group.setFrozen(false);
        group.setFrozenAt(null);
        group.setFrozenReason(null);
        group.setUpdatedAt(now);
        GroupEntity saved = groupRepository.save(group);

        auditLogRepository.save(new AuditLogEntity(
                adminId,
                ACTION_GROUP_UNFROZEN,
                ENTITY_TYPE_GROUP,
                saved.getId(),
                Map.copyOf(beforeState),
                Map.of("frozen", false)
        ));

        long memberCount = groupMemberRepository.countByGroupId(groupId);
        long openReportCount = reportRepository.countByGroupIdAndStatus(groupId, ReportStatus.OPEN);
        return AdminGroupResponse.from(saved, memberCount, openReportCount);
    }

    /**
     * Force-deletes a group as an administrator, invalidates the member cache, invokes downstream
     * cleanup calls, and writes an {@code audit_log} record.
     */
    @Transactional
    public void deleteGroup(UUID groupId, UUID adminId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        Objects.requireNonNull(adminId, "adminId must not be null");

        GroupEntity group = findGroupOrThrow(groupId);
        Map<String, Object> beforeState = Map.of(
                "name", group.getName(),
                "ownerId", group.getOwnerId().toString(),
                "frozen", group.isFrozen()
        );

        groupRepository.delete(group);
        if (groupMemberCache != null) {
            groupMemberCache.invalidate(groupId);
        }
        groupCleanupClient.cleanupDeletedGroup(groupId);

        auditLogRepository.save(new AuditLogEntity(
                adminId,
                ACTION_GROUP_DELETED,
                ENTITY_TYPE_GROUP,
                groupId,
                beforeState,
                Map.of("deleted", true)
        ));
    }

    private GroupEntity findGroupOrThrow(UUID groupId) {
        return groupRepository.findById(groupId)
                .orElseThrow(() -> Status.NOT_FOUND
                        .withDescription("Group not found: " + groupId)
                        .asRuntimeException());
    }

    private static String normalizeSearch(String search) {
        if (search == null || search.isBlank()) {
            return null;
        }
        String trimmed = search.trim();
        if (trimmed.length() > MAX_SEARCH_LENGTH) {
            throw new IllegalArgumentException("search must not exceed " + MAX_SEARCH_LENGTH + " characters");
        }
        return trimmed;
    }

    private static String toLikePattern(String search) {
        String escaped = search.toLowerCase(Locale.ROOT)
                .replace("\\", "\\\\")
                .replace("%", "\\%")
                .replace("_", "\\_");
        return "%" + escaped + "%";
    }
}
