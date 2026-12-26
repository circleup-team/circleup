package com.circleup.location.service;

import com.circleup.location.entity.ShareType;
import java.util.UUID;

/**
 * Published after a live share or pin is created so listeners running {@code AFTER_COMMIT} can
 * post a location card into the group's chat without leaking coordinates or labels into logs.
 */
public record LocationShared(
        UUID shareId,
        UUID groupId,
        UUID userId,
        String orgId,
        String region,
        ShareType type,
        Integer durationMinutes,
        String label
) {
    @Override
    public String toString() {
        return "LocationShared[shareId=" + shareId + ", groupId=" + groupId + ", type=" + type + "]";
    }
}

