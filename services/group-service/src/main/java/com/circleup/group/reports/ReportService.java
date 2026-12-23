package com.circleup.group.reports;

import com.circleup.group.group.GroupRepository;
import com.circleup.group.rules.AuditLogEntity;
import com.circleup.group.rules.AuditLogRepository;
import io.grpc.Status;
import java.time.Clock;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Application service managing user moderation report submission and admin review/resolution
 * (FR-GRP-11).
 */
@Service
public class ReportService {

    static final String ENTITY_TYPE_REPORT = "REPORT";
    static final String ACTION_REPORT_STATUS_UPDATED = "REPORT_STATUS_UPDATED";

    private final ReportRepository reportRepository;
    private final GroupRepository groupRepository;
    private final AuditLogRepository auditLogRepository;
    private final Clock clock;

    @Autowired
    public ReportService(
            ReportRepository reportRepository,
            GroupRepository groupRepository,
            AuditLogRepository auditLogRepository
    ) {
        this(reportRepository, groupRepository, auditLogRepository, Clock.systemUTC());
    }

    public ReportService(
            ReportRepository reportRepository,
            GroupRepository groupRepository,
            AuditLogRepository auditLogRepository,
            Clock clock
    ) {
        this.reportRepository = Objects.requireNonNull(reportRepository, "reportRepository must not be null");
        this.groupRepository = Objects.requireNonNull(groupRepository, "groupRepository must not be null");
        this.auditLogRepository = Objects.requireNonNull(auditLogRepository, "auditLogRepository must not be null");
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
    }

    /**
     * Submits a new moderation report against a group and/or member.
     */
    @Transactional
    public ReportResponse submitReport(CreateReportRequest request, UUID reporterId) {
        Objects.requireNonNull(request, "request must not be null");
        Objects.requireNonNull(reporterId, "reporterId must not be null");

        if (request.groupId() == null && request.targetUserId() == null) {
            throw new IllegalArgumentException("At least one of groupId or targetUserId must be provided");
        }
        if (request.targetUserId() != null && request.targetUserId().equals(reporterId)) {
            throw new IllegalArgumentException("Cannot submit a report against yourself");
        }
        if (request.reason() == null || request.reason().isBlank()) {
            throw new IllegalArgumentException("reason must not be blank");
        }
        if (request.groupId() != null && !groupRepository.existsById(request.groupId())) {
            throw Status.NOT_FOUND
                    .withDescription("Group not found: " + request.groupId())
                    .asRuntimeException();
        }

        String normalizedReason = request.reason().trim();
        String normalizedDetails = normalizeOptionalText(request.details());

        Instant now = Instant.now(clock);
        ReportEntity report = new ReportEntity(
                reporterId,
                request.groupId(),
                request.targetUserId(),
                normalizedReason,
                normalizedDetails
        );
        report.setStatus(ReportStatus.OPEN);
        report.setCreatedAt(now);
        report.setUpdatedAt(now);
        return ReportResponse.from(reportRepository.save(report));
    }

    /**
     * Lists moderation reports created by the authenticated user.
     */
    @Transactional(readOnly = true)
    public Page<ReportResponse> listMyReports(UUID reporterId, Pageable pageable) {
        Objects.requireNonNull(reporterId, "reporterId must not be null");
        Objects.requireNonNull(pageable, "pageable must not be null");
        return reportRepository.findByReporterIdOrderByCreatedAtDesc(reporterId, pageable)
                .map(ReportResponse::from);
    }

    /**
     * Lists moderation reports for admins, optionally filtered by status and/or groupId.
     */
    @Transactional(readOnly = true)
    public Page<ReportResponse> listReports(ReportStatus status, UUID groupId, Pageable pageable) {
        Objects.requireNonNull(pageable, "pageable must not be null");
        Page<ReportEntity> page;
        if (status != null && groupId != null) {
            page = reportRepository.findByStatusAndGroupIdOrderByCreatedAtDesc(status, groupId, pageable);
        } else if (status != null) {
            page = reportRepository.findByStatusOrderByCreatedAtDesc(status, pageable);
        } else if (groupId != null) {
            page = reportRepository.findByGroupIdOrderByCreatedAtDesc(groupId, pageable);
        } else {
            page = reportRepository.findAllByOrderByCreatedAtDesc(pageable);
        }
        return page.map(ReportResponse::from);
    }

    /**
     * Fetches a single moderation report by ID.
     */
    @Transactional(readOnly = true)
    public ReportResponse getReport(UUID reportId) {
        Objects.requireNonNull(reportId, "reportId must not be null");
        return ReportResponse.from(findReportOrThrow(reportId));
    }

    /**
     * Updates a moderation report's status and writes an {@code audit_log} record.
     */
    @Transactional
    public ReportResponse updateReportStatus(
            UUID reportId,
            ReportStatus newStatus,
            String resolutionNote,
            UUID adminActorId
    ) {
        Objects.requireNonNull(reportId, "reportId must not be null");
        Objects.requireNonNull(newStatus, "newStatus must not be null");
        Objects.requireNonNull(adminActorId, "adminActorId must not be null");

        ReportEntity report = findReportOrThrow(reportId);
        ReportStatus currentStatus = report.getStatus();
        validateTransition(currentStatus, newStatus);

        Map<String, Object> beforeState = Map.of("status", currentStatus.name());

        Instant now = Instant.now(clock);
        report.setStatus(newStatus);
        report.setUpdatedAt(now);
        ReportEntity saved = reportRepository.save(report);

        Map<String, Object> afterState = new LinkedHashMap<>();
        afterState.put("status", saved.getStatus().name());
        String normalizedNote = normalizeOptionalText(resolutionNote);
        if (normalizedNote != null) {
            afterState.put("resolutionNote", normalizedNote);
        }

        auditLogRepository.save(new AuditLogEntity(
                adminActorId,
                ACTION_REPORT_STATUS_UPDATED,
                ENTITY_TYPE_REPORT,
                saved.getId(),
                beforeState,
                Map.copyOf(afterState)
        ));

        return ReportResponse.from(saved);
    }

    private ReportEntity findReportOrThrow(UUID reportId) {
        return reportRepository.findById(reportId)
                .orElseThrow(() -> Status.NOT_FOUND
                        .withDescription("Report not found: " + reportId)
                        .asRuntimeException());
    }

    private static void validateTransition(ReportStatus current, ReportStatus target) {
        if (current == target) {
            throw Status.ABORTED
                    .withDescription("Report is already in status " + target)
                    .asRuntimeException();
        }
        if ((current == ReportStatus.RESOLVED || current == ReportStatus.DISMISSED)
                && (target == ReportStatus.OPEN || target == ReportStatus.IN_REVIEW)) {
            throw Status.ABORTED
                    .withDescription("Cannot reopen report from terminal status " + current)
                    .asRuntimeException();
        }
    }

    private static String normalizeOptionalText(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        return raw.trim();
    }
}
