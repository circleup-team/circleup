package com.circleup.group.group;

import java.util.UUID;

/**
 * Contact derived from shared group membership without requiring a separate contacts table.
 */
public record ContactResponse(
        UUID userId,
        String displayName,
        int sharedGroupCount,
        UUID primarySharedGroupId,
        String primarySharedGroupName
) {
}
