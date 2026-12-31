package com.circleup.group.group;

import java.util.UUID;

/**
 * Contact derived from shared group membership without requiring a separate contacts table, or a friend. A
 * friend who shares no group has a count of 0 and no primary group.
 */
public record ContactResponse(
        UUID userId,
        String displayName,
        int sharedGroupCount,
        UUID primarySharedGroupId,
        String primarySharedGroupName
) {
}
