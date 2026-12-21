package com.circleup.call.calls;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface CallParticipantRepository extends JpaRepository<CallParticipantEntity, UUID> {

    /** The user's current stay in the call, if they are in it. */
    Optional<CallParticipantEntity> findByCallIdAndUserIdAndLeftAtIsNull(UUID callId, UUID userId);

    /** Everyone in the call now, in the order they joined. */
    List<CallParticipantEntity> findByCallIdAndLeftAtIsNullOrderByJoinedAtAsc(UUID callId);

    long countByCallIdAndLeftAtIsNull(UUID callId);
}
