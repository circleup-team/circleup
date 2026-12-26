package com.circleup.call.calls;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface CallParticipantRepository extends JpaRepository<CallParticipantEntity, UUID> {

    /** The user's current stay in the call, if they are in it. */
    Optional<CallParticipantEntity> findByCallIdAndUserIdAndLeftAtIsNull(UUID callId, UUID userId);

    /** Everyone in the call now, in the order they joined. */
    List<CallParticipantEntity> findByCallIdAndLeftAtIsNullOrderByJoinedAtAsc(UUID callId);

    /** Everyone who was ever in the call. */
    @Query("select distinct p.userId from CallParticipantEntity p where p.callId = :callId")
    List<UUID> findUserIdsByCallId(@Param("callId") UUID callId);

    long countByCallIdAndLeftAtIsNull(UUID callId);

    /** When this user first joined the call; empty if they never did. */
    Optional<CallParticipantEntity> findFirstByCallIdAndUserIdOrderByJoinedAtAsc(UUID callId, UUID userId);
}
