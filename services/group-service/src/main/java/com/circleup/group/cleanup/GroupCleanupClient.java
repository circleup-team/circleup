package com.circleup.group.cleanup;

import java.util.UUID;

/**
 * Downstream gRPC cleanup adapter invoked when members leave/are removed or a group is deleted
 * (Task A-16).
 */
public interface GroupCleanupClient {

    /**
     * Default no-op implementation used by unit tests that do not focus on downstream cleanup.
     */
    GroupCleanupClient NOOP = new GroupCleanupClient() {
        @Override
        public void stopUserShares(UUID groupId, UUID userId) {
            // Intentional no-op.
        }

        @Override
        public void cleanupDeletedGroup(UUID groupId) {
            // Intentional no-op.
        }
    };

    /**
     * Stops active location shares for a specific user within a group upon member removal or leave.
     */
    void stopUserShares(UUID groupId, UUID userId);

    /**
     * Stops all group location shares, deletes group media, and cancels upcoming group events when
     * a group is deleted.
     */
    void cleanupDeletedGroup(UUID groupId);
}
