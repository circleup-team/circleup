package com.circleup.group.group;

import jakarta.validation.constraints.Size;
import java.util.Map;

/**
 * Request payload for updating a group ({@code PUT} / {@code PATCH /api/groups/{groupId}}).
 */
public record UpdateGroupRequest(
        @Size(max = 120, message = "name must not exceed 120 characters")
        String name,
        @Size(max = 2000, message = "description must not exceed 2000 characters")
        String description,
        Map<String, Object> metadata
) {
}
