package com.circleup.auth.dto;

import java.time.Instant;
import java.util.UUID;

/**
 * A device the caller is signed in on.
 *
 * @param userAgent the browser's own description; null for sign-ins from before sessions were kept
 * @param current   whether this request came from it
 */
public record SessionDto(UUID id, String userAgent, Instant createdAt, Instant lastUsedAt, boolean current) {
}
