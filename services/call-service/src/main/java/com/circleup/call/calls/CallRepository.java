package com.circleup.call.calls;

import jakarta.persistence.LockModeType;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface CallRepository extends JpaRepository<CallEntity, UUID> {

    /**
     * Reads the call and locks its row until the transaction ends, so that joins, leaves, declines
     * and the end of one call happen one after another.
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select c from CallEntity c where c.id = :id")
    Optional<CallEntity> findByIdForUpdate(@Param("id") UUID id);

    Optional<CallEntity> findFirstByGroupIdAndStatusNot(UUID groupId, CallStatus status);

    /** The group's ringing or active call. There is at most one. */
    default Optional<CallEntity> findOpenCall(UUID groupId) {
        return findFirstByGroupIdAndStatusNot(groupId, CallStatus.ENDED);
    }

    /** Active or ringing 1:1 call between two users in either direction. */
    @Query("""
            SELECT c FROM CallEntity c
            WHERE c.callScope = com.circleup.call.calls.CallScope.DIRECT
              AND c.status <> com.circleup.call.calls.CallStatus.ENDED
              AND ((c.startedBy = :userA AND c.targetUserId = :userB)
                OR (c.startedBy = :userB AND c.targetUserId = :userA))
            """)
    Optional<CallEntity> findOpenDirectCall(@Param("userA") UUID userA, @Param("userB") UUID userB);

    /** Calls not in {@code status}, in the order and number the page asks for. For the admin list. */
    List<CallEntity> findByStatusNot(CallStatus status, Pageable page);

    long countByStatusNot(CallStatus status);

    /**
     * One page of the calls that have not ended and started at or before {@code startedBy}, oldest
     * first, for the auto-end job. Pages follow each other by (started_at, id): pass the last call
     * of the previous page, or {@link Instant#EPOCH} and the nil UUID for the first page. Calls
     * that end in between do not shift the pages, as an offset would.
     */
    @Query(value = """
            SELECT * FROM calls
            WHERE status <> 'ENDED'
              AND started_at <= :startedBy
              AND (started_at, id) > (:afterStartedAt, :afterId)
            ORDER BY started_at, id
            LIMIT :limit
            """, nativeQuery = true)
    List<CallEntity> findOpenStartedBy(
            @Param("startedBy") Instant startedBy,
            @Param("afterStartedAt") Instant afterStartedAt,
            @Param("afterId") UUID afterId,
            @Param("limit") int limit);
}
