package com.circleup.events.rules;

import java.util.List;

/**
 * Response of {@code GET /api/v1/admin/events/rules}.
 */
public record EventRulesListResponse(List<EventRuleDto> items, int total) {
}
