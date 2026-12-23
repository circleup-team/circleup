package com.circleup.group.reports;

/**
 * Moderation statuses allowed by {@code chk_reports_status} in {@code V1__init_group_schema.sql}.
 */
public enum ReportStatus {
    OPEN,
    IN_REVIEW,
    RESOLVED,
    DISMISSED
}
