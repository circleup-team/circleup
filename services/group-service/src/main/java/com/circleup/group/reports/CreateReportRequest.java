package com.circleup.group.reports;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.UUID;

/**
 * Request payload for submitting a group or member moderation report (FR-GRP-11).
 */
public record CreateReportRequest(
        UUID groupId,
        UUID targetUserId,
        @NotBlank(message = "reason must not be blank")
        @Size(max = 128, message = "reason must not exceed 128 characters")
        String reason,
        @Size(max = 2000, message = "details must not exceed 2000 characters")
        String details
) {
}
