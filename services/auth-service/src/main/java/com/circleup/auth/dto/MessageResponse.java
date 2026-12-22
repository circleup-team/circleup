package com.circleup.auth.dto;

import java.time.Instant;

/**
 * Simple acknowledgement response for state-changing endpoints such as password updates.
 */
public record MessageResponse(
        String message,
        Instant timestamp
) {
}
