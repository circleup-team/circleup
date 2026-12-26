package com.circleup.group.group;

import java.util.Collection;
import java.util.Map;
import java.util.UUID;

/**
 * Resolves user display names in batches for group member listings without exposing auth secrets
 * or failing group operations when the auth peer is unavailable.
 */
@FunctionalInterface
public interface UserProfileLookup {

    /** No-op fallback returning an empty map so callers fall back to {@code "Unknown member"}. */
    UserProfileLookup NOOP = userIds -> Map.of();

    /**
     * Resolves display names keyed by {@code userId}. Entries for unknown or unreachable users may
     * be omitted.
     */
    Map<UUID, String> findDisplayNames(Collection<UUID> userIds);

    /**
     * Resolves profile photo addresses keyed by {@code userId}. Users without a photo, and unknown
     * or unreachable ones, are omitted.
     */
    default Map<UUID, String> findAvatarUrls(Collection<UUID> userIds) {
        return Map.of();
    }
}
