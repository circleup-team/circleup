package com.circleup.group.settings;

import java.util.UUID;

/**
 * How the caller keeps a group in their own list.
 *
 * @param muted    no notifications about new chat messages; calls, events and payments still notify
 * @param archived shown under "Archived" instead of in the group list
 */
public record GroupSettingsResponse(UUID groupId, boolean muted, boolean archived) {
}
