package com.circleup.chat.slowmode;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

/**
 * Persistence access for stacked slow-mode messages (#13).
 */
public interface SlowModeQueueRepository extends JpaRepository<SlowModeQueueEntity, UUID> {

    List<SlowModeQueueEntity> findByGroupIdAndSenderIdAndStatusOrderByScheduledReleaseAtAscCreatedAtAsc(
            UUID groupId, UUID senderId, SlowModeQueueStatus status);

    Optional<SlowModeQueueEntity> findByIdAndGroupId(UUID id, UUID groupId);

    @Query("""
            SELECT DISTINCT e.groupId, e.senderId
            FROM SlowModeQueueEntity e
            WHERE e.status = com.circleup.chat.slowmode.SlowModeQueueStatus.PENDING
            """)
    List<Object[]> findDistinctPendingGroupUsers();
}
