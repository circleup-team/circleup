package com.circleup.group.group;

import java.time.Instant;
import java.util.UUID;

/**
 * Authoritative server-side lookup for a user's account creation timestamp in {@code auth-service}.
 */
@FunctionalInterface
public interface UserAccountLookup {

    /**
     * Returns when {@code userId}'s account was created in {@code auth-service}.
     *
     * @throws io.grpc.StatusRuntimeException with {@code NOT_FOUND} if the user does not exist, or
     *         {@code UNAVAILABLE} if {@code auth-service} cannot answer
     */
    Instant getAccountCreatedAt(UUID userId);
}
