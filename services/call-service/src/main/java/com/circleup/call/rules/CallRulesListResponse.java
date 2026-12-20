package com.circleup.call.rules;

import java.util.List;

/**
 * Response of {@code GET /api/v1/admin/call/rules}.
 */
public record CallRulesListResponse(List<CallRuleDto> items, int total) {
}
