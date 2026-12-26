package com.circleup.chat.rules;

import java.util.List;

/**
 * Response of {@code GET /api/v1/admin/chat/rules}.
 */
public record ChatRulesListResponse(List<ChatRuleDto> items, int total) {
}
