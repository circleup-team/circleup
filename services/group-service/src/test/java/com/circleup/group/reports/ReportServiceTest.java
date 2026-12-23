package com.circleup.group.reports;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.group.group.GroupRepository;
import com.circleup.group.rules.AuditLogEntity;
import com.circleup.group.rules.AuditLogRepository;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;

class ReportServiceTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-23T09:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);

    private ReportRepository reportRepository;
    private GroupRepository groupRepository;
    private AuditLogRepository auditLogRepository;
    private ReportService reportService;

    @BeforeEach
    void setUp() {
        reportRepository = mock(ReportRepository.class);
        groupRepository = mock(GroupRepository.class);
        auditLogRepository = mock(AuditLogRepository.class);
        reportService = new ReportService(reportRepository, groupRepository, auditLogRepository, FIXED_CLOCK);
    }

    @Test
    void submitReportPersistsOpenReportAndValidatesTargetAndGroupExistence() {
        UUID reporterId = UUID.randomUUID();
        UUID groupId = UUID.randomUUID();
        UUID targetUserId = UUID.randomUUID();
        UUID reportId = UUID.randomUUID();

        when(groupRepository.existsById(groupId)).thenReturn(true);
        when(reportRepository.save(any(ReportEntity.class))).thenAnswer(inv -> {
            ReportEntity saved = inv.getArgument(0, ReportEntity.class);
            saved.setId(reportId);
            return saved;
        });

        ReportResponse created = reportService.submitReport(
                new CreateReportRequest(groupId, targetUserId, "  Spam links  ", "  Posting phishing URLs "),
                reporterId
        );

        assertThat(created.id()).isEqualTo(reportId);
        assertThat(created.reporterId()).isEqualTo(reporterId);
        assertThat(created.groupId()).isEqualTo(groupId);
        assertThat(created.targetUserId()).isEqualTo(targetUserId);
        assertThat(created.reason()).isEqualTo("Spam links");
        assertThat(created.details()).isEqualTo("Posting phishing URLs");
        assertThat(created.status()).isEqualTo(ReportStatus.OPEN);

        assertThatThrownBy(() -> reportService.submitReport(
                new CreateReportRequest(null, null, "Spam", null), reporterId))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("groupId or targetUserId");

        assertThatThrownBy(() -> reportService.submitReport(
                new CreateReportRequest(null, reporterId, "Self", null), reporterId))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("yourself");

        UUID missingGroupId = UUID.randomUUID();
        when(groupRepository.existsById(missingGroupId)).thenReturn(false);
        assertThatThrownBy(() -> reportService.submitReport(
                new CreateReportRequest(missingGroupId, null, "Abuse", null), reporterId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.NOT_FOUND);
    }

    @Test
    void listReportsAppliesStatusAndGroupFilters() {
        UUID groupId = UUID.randomUUID();
        PageRequest pageable = PageRequest.of(0, 10);
        ReportEntity entity = new ReportEntity(UUID.randomUUID(), groupId, null, "Abuse", null);
        entity.setId(UUID.randomUUID());
        entity.setCreatedAt(FIXED_NOW);
        entity.setUpdatedAt(FIXED_NOW);

        when(reportRepository.findByStatusAndGroupIdOrderByCreatedAtDesc(ReportStatus.OPEN, groupId, pageable))
                .thenReturn(new PageImpl<>(List.of(entity), pageable, 1));
        when(reportRepository.findByStatusOrderByCreatedAtDesc(ReportStatus.OPEN, pageable))
                .thenReturn(new PageImpl<>(List.of(entity), pageable, 1));
        when(reportRepository.findByGroupIdOrderByCreatedAtDesc(groupId, pageable))
                .thenReturn(new PageImpl<>(List.of(entity), pageable, 1));
        when(reportRepository.findAllByOrderByCreatedAtDesc(pageable))
                .thenReturn(new PageImpl<>(List.of(entity), pageable, 1));

        assertThat(reportService.listReports(ReportStatus.OPEN, groupId, pageable).getTotalElements()).isEqualTo(1);
        assertThat(reportService.listReports(ReportStatus.OPEN, null, pageable).getTotalElements()).isEqualTo(1);
        assertThat(reportService.listReports(null, groupId, pageable).getTotalElements()).isEqualTo(1);
        assertThat(reportService.listReports(null, null, pageable).getTotalElements()).isEqualTo(1);
    }

    @Test
    void updateReportStatusRecordsAuditLogAndRejectsInvalidTransitions() {
        UUID reportId = UUID.randomUUID();
        UUID adminId = UUID.randomUUID();
        ReportEntity report = new ReportEntity(UUID.randomUUID(), UUID.randomUUID(), null, "Harassment", null);
        report.setId(reportId);
        report.setStatus(ReportStatus.OPEN);
        report.setCreatedAt(FIXED_NOW);
        report.setUpdatedAt(FIXED_NOW);

        when(reportRepository.findById(reportId)).thenReturn(Optional.of(report));
        when(reportRepository.save(any(ReportEntity.class))).thenAnswer(inv -> inv.getArgument(0, ReportEntity.class));

        ReportResponse resolved = reportService.updateReportStatus(
                reportId,
                ReportStatus.RESOLVED,
                "Warning issued",
                adminId
        );
        assertThat(resolved.status()).isEqualTo(ReportStatus.RESOLVED);

        ArgumentCaptor<AuditLogEntity> auditCaptor = ArgumentCaptor.forClass(AuditLogEntity.class);
        verify(auditLogRepository).save(auditCaptor.capture());
        AuditLogEntity audit = auditCaptor.getValue();
        assertThat(audit.getActorId()).isEqualTo(adminId);
        assertThat(audit.getAction()).isEqualTo(ReportService.ACTION_REPORT_STATUS_UPDATED);
        assertThat(audit.getBeforeState()).containsEntry("status", "OPEN");
        assertThat(audit.getAfterState())
                .containsEntry("status", "RESOLVED")
                .containsEntry("resolutionNote", "Warning issued");

        assertThatThrownBy(() -> reportService.updateReportStatus(reportId, ReportStatus.RESOLVED, null, adminId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.ABORTED);

        assertThatThrownBy(() -> reportService.updateReportStatus(reportId, ReportStatus.OPEN, null, adminId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.ABORTED);

        UUID missingReportId = UUID.randomUUID();
        when(reportRepository.findById(missingReportId)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> reportService.updateReportStatus(
                missingReportId, ReportStatus.DISMISSED, null, adminId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.NOT_FOUND);
        verify(auditLogRepository).save(any(AuditLogEntity.class)); // still only 1 invocation from the successful update
    }
}
