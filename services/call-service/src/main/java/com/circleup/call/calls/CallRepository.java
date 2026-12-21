package com.circleup.call.calls;

import jakarta.persistence.LockModeType;
import java.util.Optional;
import java.util.UUID;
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
}
