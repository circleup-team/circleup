package com.circleup.group.reports;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

/**
 * Request payload for updating a moderation report's status (FR-GRP-11).
 */
public record UpdateReportStatusRequest(
        @NotNull(message = "status is required")
        ReportStatus status,
        @Size(max = 1000, message = "resolutionNote must not exceed 1000 characters")
        String resolutionNote
) {
}
