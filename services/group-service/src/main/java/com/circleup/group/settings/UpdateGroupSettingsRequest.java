package com.circleup.group.settings;

/** Body of {@code PATCH /api/groups/{groupId}/settings}; what is left out stays as it is. */
public record UpdateGroupSettingsRequest(Boolean muted, Boolean archived) {
}
