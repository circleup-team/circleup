package com.circleup.call.calls;

import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface CallRepository extends JpaRepository<CallEntity, UUID> {

    Optional<CallEntity> findFirstByGroupIdAndStatusNot(UUID groupId, CallStatus status);

    /** The group's ringing or active call. There is at most one. */
    default Optional<CallEntity> findOpenCall(UUID groupId) {
        return findFirstByGroupIdAndStatusNot(groupId, CallStatus.ENDED);
    }
}
