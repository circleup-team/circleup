package com.circleup.group.reports;

import java.time.Instant;
import java.util.UUID;

/**
 * API representation of a group/member moderation report.
 */
public record ReportResponse(
        UUID id,
        UUID reporterId,
        UUID groupId,
        UUID targetUserId,
        String reason,
        String details,
        ReportStatus status,
        Instant createdAt,
        Instant updatedAt
) {

    public static ReportResponse from(ReportEntity entity) {
        return new ReportResponse(
                entity.getId(),
                entity.getReporterId(),
                entity.getGroupId(),
                entity.getTargetUserId(),
                entity.getReason(),
                entity.getDetails(),
                entity.getStatus(),
                entity.getCreatedAt(),
                entity.getUpdatedAt()
        );
    }
}
