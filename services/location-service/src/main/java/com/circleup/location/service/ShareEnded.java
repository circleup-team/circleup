package com.circleup.location.service;

import java.time.Instant;
import java.util.UUID;

/** Consumers must use AFTER_COMMIT. No position or label belongs in this event. */
public record ShareEnded(UUID shareId, UUID groupId, UUID userId, Instant stoppedAt) {}
