package com.circleup.call.calls;

import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface CallDeclineRepository extends JpaRepository<CallDeclineEntity, CallDeclineEntity.Key> {

    @Query("select d.id.userId from CallDeclineEntity d where d.id.callId = :callId")
    List<UUID> findUserIdsByCallId(@Param("callId") UUID callId);
}
