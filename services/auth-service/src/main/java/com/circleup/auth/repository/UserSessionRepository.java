package com.circleup.auth.repository;

import com.circleup.auth.entity.UserSessionEntity;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface UserSessionRepository extends JpaRepository<UserSessionEntity, UUID> {

    /** Sessions that can still be refreshed, the one used last first. */
    @Query("""
            SELECT s FROM UserSessionEntity s
             WHERE s.userId = :userId
               AND EXISTS (SELECT t.id FROM RefreshTokenEntity t
                            WHERE t.sessionId = s.id AND t.revokedAt IS NULL AND t.expiresAt > :now)
             ORDER BY s.lastUsedAt DESC, s.id
            """)
    List<UserSessionEntity> findActive(@Param("userId") UUID userId, @Param("now") Instant now);

    @Modifying(flushAutomatically = true)
    @Query("UPDATE UserSessionEntity s SET s.lastUsedAt = :now WHERE s.id = :id")
    int markUsed(@Param("id") UUID id, @Param("now") Instant now);
}
