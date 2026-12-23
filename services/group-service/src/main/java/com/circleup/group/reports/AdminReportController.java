package com.circleup.group.reports;

import com.circleup.common.security.CurrentUser;
import com.circleup.group.admin.AdminControllerSupport;
import com.circleup.group.group.PagedResponse;
import jakarta.validation.Valid;
import java.util.Objects;
import java.util.UUID;
import org.springframework.data.domain.PageRequest;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Admin REST endpoints for listing, inspecting, and moderating user reports (FR-GRP-11).
 */
@RestController
@RequestMapping({"/api/admin/reports", "/api/v1/admin/reports"})
public class AdminReportController {

    private final ReportService reportService;

    public AdminReportController(ReportService reportService) {
        this.reportService = Objects.requireNonNull(reportService, "reportService must not be null");
    }

    @GetMapping
    public PagedResponse<ReportResponse> listReports(
            @RequestParam(required = false) ReportStatus status,
            @RequestParam(required = false) UUID groupId,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        AdminControllerSupport.requireAdminActorId(currentUser);
        AdminControllerSupport.validatePagination(page, size);
        return PagedResponse.from(reportService.listReports(status, groupId, PageRequest.of(page, size)));
    }

    @GetMapping("/{reportId}")
    public ReportResponse getReport(
            @PathVariable UUID reportId,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        AdminControllerSupport.requireAdminActorId(currentUser);
        return reportService.getReport(reportId);
    }

    @PatchMapping("/{reportId}")
    public ReportResponse patchReportStatus(
            @PathVariable UUID reportId,
            @Valid @RequestBody UpdateReportStatusRequest request,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        UUID adminId = AdminControllerSupport.requireAdminActorId(currentUser);
        return reportService.updateReportStatus(reportId, request.status(), request.resolutionNote(), adminId);
    }

    @PutMapping("/{reportId}/status")
    public ReportResponse updateReportStatus(
            @PathVariable UUID reportId,
            @Valid @RequestBody UpdateReportStatusRequest request,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        UUID adminId = AdminControllerSupport.requireAdminActorId(currentUser);
        return reportService.updateReportStatus(reportId, request.status(), request.resolutionNote(), adminId);
    }
}
