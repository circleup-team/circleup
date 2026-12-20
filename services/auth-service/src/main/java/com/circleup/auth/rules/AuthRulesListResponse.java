package com.circleup.auth.rules;

import java.util.List;

/**
 * Response payload for {@code GET /api/v1/admin/auth/rules}.
 */
public record AuthRulesListResponse(
        List<AuthRuleDto> items,
        int total
) {

    public AuthRulesListResponse {
        items = items == null ? List.of() : List.copyOf(items);
    }
}

