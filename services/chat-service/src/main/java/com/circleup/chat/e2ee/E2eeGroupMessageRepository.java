package com.circleup.chat.e2ee;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface E2eeGroupMessageRepository extends JpaRepository<E2eeGroupMessageEntity, UUID> {

    @Query("""
            select max(m.epoch) from E2eeGroupMessageEntity m
            where m.groupId = :groupId and m.kind = 'COMMIT'""")
    Optional<Long> findLatestCommitEpoch(UUID groupId);

    @Query("""
            select m from E2eeGroupMessageEntity m
            where m.groupId = :groupId
              and m.seq > :afterSeq
              and (m.kind = 'COMMIT' or (m.kind = 'WELCOME' and m.targetDeviceId = :deviceId))
            order by m.seq asc""")
    List<E2eeGroupMessageEntity> findEventsAfter(UUID groupId, long afterSeq, UUID deviceId);
}
