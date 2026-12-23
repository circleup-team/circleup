package com.circleup.group.admin;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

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
import io.grpc.StatusRuntimeException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;

class AdminGroupServiceTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-23T09:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);

    private GroupRepository groupRepository;
    private GroupMemberRepository groupMemberRepository;
    private ReportRepository reportRepository;
    private AuditLogRepository auditLogRepository;
    private GroupMemberCache groupMemberCache;
    private GroupCleanupClient groupCleanupClient;
    private AdminGroupService adminGroupService;

    @BeforeEach
    void setUp() {
        groupRepository = mock(GroupRepository.class);
        groupMemberRepository = mock(GroupMemberRepository.class);
        reportRepository = mock(ReportRepository.class);
        auditLogRepository = mock(AuditLogRepository.class);
        groupMemberCache = mock(GroupMemberCache.class);
        groupCleanupClient = mock(GroupCleanupClient.class);
        adminGroupService = new AdminGroupService(
                groupRepository,
                groupMemberRepository,
                reportRepository,
                auditLogRepository,
                groupMemberCache,
                groupCleanupClient,
                FIXED_CLOCK
        );
    }

    @Test
    void listGroupsAppliesSearchAndFrozenFiltersWithCounts() {
        UUID groupId = UUID.randomUUID();
        GroupEntity group = new GroupEntity("Hikers", UUID.randomUUID(), "Mountain group", Map.of());
        group.setId(groupId);
        group.setFrozen(true);
        group.setFrozenAt(FIXED_NOW);
        group.setFrozenReason("Moderation review");
        group.setCreatedAt(FIXED_NOW);
        group.setUpdatedAt(FIXED_NOW);

        PageRequest pageable = PageRequest.of(0, 10);
        when(groupRepository.searchAllByFrozenAndNameLike(eq(true), eq("%hiker%"), eq(pageable)))
                .thenReturn(new PageImpl<>(List.of(group), pageable, 1));
        when(groupMemberRepository.countMembersByGroupIds(List.of(groupId)))
                .thenReturn(List.of(memberCount(groupId, 12L)));
        when(reportRepository.countByGroupIdsAndStatus(List.of(groupId), ReportStatus.OPEN))
                .thenReturn(List.of(reportCount(groupId, 3L)));

        Page<AdminGroupResponse> page = adminGroupService.listGroups("Hiker", true, pageable);

        assertThat(page.getTotalElements()).isEqualTo(1);
        AdminGroupResponse item = page.getContent().get(0);
        assertThat(item.id()).isEqualTo(groupId);
        assertThat(item.memberCount()).isEqualTo(12L);
        assertThat(item.openReportCount()).isEqualTo(3L);
        assertThat(item.frozen()).isTrue();
    }

    @Test
    void freezeAndUnfreezeUpdateStateRecordAuditAndRejectDuplicateTransitions() {
        UUID groupId = UUID.randomUUID();
        UUID adminId = UUID.randomUUID();
        GroupEntity group = new GroupEntity("Runners", UUID.randomUUID(), null, Map.of());
        group.setId(groupId);
        group.setCreatedAt(FIXED_NOW);
        group.setUpdatedAt(FIXED_NOW);

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(groupRepository.save(any(GroupEntity.class))).thenAnswer(inv -> inv.getArgument(0, GroupEntity.class));
        when(groupMemberRepository.countByGroupId(groupId)).thenReturn(4L);
        when(reportRepository.countByGroupIdAndStatus(groupId, ReportStatus.OPEN)).thenReturn(1L);

        AdminGroupResponse frozen = adminGroupService.freezeGroup(groupId, "Policy violation", adminId);
        assertThat(frozen.frozen()).isTrue();
        assertThat(frozen.frozenAt()).isEqualTo(FIXED_NOW);
        assertThat(frozen.frozenReason()).isEqualTo("Policy violation");

        assertThatThrownBy(() -> adminGroupService.freezeGroup(groupId, "Again", adminId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.ABORTED);

        AdminGroupResponse unfrozen = adminGroupService.unfreezeGroup(groupId, adminId);
        assertThat(unfrozen.frozen()).isFalse();
        assertThat(unfrozen.frozenAt()).isNull();
        assertThat(unfrozen.frozenReason()).isNull();

        assertThatThrownBy(() -> adminGroupService.unfreezeGroup(groupId, adminId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.ABORTED);

        verify(auditLogRepository, org.mockito.Mockito.times(2)).save(any(AuditLogEntity.class));
    }

    @Test
    void adminDeleteGroupInvalidatesCacheTriggersCleanupAndLogsAudit() {
        UUID groupId = UUID.randomUUID();
        UUID adminId = UUID.randomUUID();
        GroupEntity group = new GroupEntity("Bad Group", UUID.randomUUID(), null, Map.of());
        group.setId(groupId);

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));

        adminGroupService.deleteGroup(groupId, adminId);

        verify(groupRepository).delete(group);
        verify(groupMemberCache).invalidate(groupId);
        verify(groupCleanupClient).cleanupDeletedGroup(groupId);

        ArgumentCaptor<AuditLogEntity> captor = ArgumentCaptor.forClass(AuditLogEntity.class);
        verify(auditLogRepository).save(captor.capture());
        assertThat(captor.getValue().getAction()).isEqualTo(AdminGroupService.ACTION_GROUP_DELETED);
        assertThat(captor.getValue().getEntityId()).isEqualTo(groupId);
    }

    private static GroupMemberRepository.GroupMemberCount memberCount(UUID groupId, long count) {
        return new GroupMemberRepository.GroupMemberCount() {
            @Override
            public UUID getGroupId() {
                return groupId;
            }

            @Override
            public long getMemberCount() {
                return count;
            }
        };
    }

    private static ReportRepository.GroupReportCount reportCount(UUID groupId, long count) {
        return new ReportRepository.GroupReportCount() {
            @Override
            public UUID getGroupId() {
                return groupId;
            }

            @Override
            public long getReportCount() {
                return count;
            }
        };
    }
}
