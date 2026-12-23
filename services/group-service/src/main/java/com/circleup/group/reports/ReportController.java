package com.circleup.group.reports;

import com.circleup.common.security.CurrentUser;
import com.circleup.group.group.PagedResponse;
import io.grpc.Status;
import jakarta.validation.Valid;
import java.util.Objects;
import java.util.UUID;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * Authenticated user REST endpoints for submitting and viewing own moderation reports (FR-GRP-11).
 */
@RestController
@RequestMapping({"/api/reports", "/api/v1/reports"})
public class ReportController {

    private static final int MAX_PAGE_SIZE = 100;

    private final ReportService reportService;

    public ReportController(ReportService reportService) {
        this.reportService = Objects.requireNonNull(reportService, "reportService must not be null");
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public ReportResponse submitReport(
            @Valid @RequestBody CreateReportRequest request,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        return reportService.submitReport(request, requireActorId(currentUser));
    }

    @GetMapping
    public PagedResponse<ReportResponse> listMyReports(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        if (page < 0) {
            throw new IllegalArgumentException("page must be greater than or equal to 0");
        }
        if (size < 1 || size > MAX_PAGE_SIZE) {
            throw new IllegalArgumentException("size must be between 1 and " + MAX_PAGE_SIZE);
        }
        return PagedResponse.from(reportService.listMyReports(
                requireActorId(currentUser),
                PageRequest.of(page, size)
        ));
    }

    private static UUID requireActorId(CurrentUser currentUser) {
        if (currentUser == null) {
            throw Status.UNAUTHENTICATED
                    .withDescription("Authenticated user is required")
                    .asRuntimeException();
        }
        return currentUser.userId();
    }
}
