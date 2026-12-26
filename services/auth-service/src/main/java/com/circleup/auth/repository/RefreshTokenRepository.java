package com.circleup.auth.repository;

import com.circleup.auth.entity.RefreshTokenEntity;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/**
 * Repository for {@link RefreshTokenEntity} persistence and atomic rotation in {@code auth_db}.
 */
public interface RefreshTokenRepository extends JpaRepository<RefreshTokenEntity, UUID> {

    Optional<RefreshTokenEntity> findByTokenHash(String tokenHash);

    /**
     * Atomically marks an active, unexpired refresh token as revoked so concurrent reuse fails.
     *
     * @return {@code 1} if this caller won consumption, {@code 0} if missing, expired, or already used
     */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
            UPDATE RefreshTokenEntity t
               SET t.revokedAt = :now
             WHERE t.tokenHash = :tokenHash
               AND t.revokedAt IS NULL
               AND t.expiresAt > :now
            """)
    int consumeActiveToken(@Param("tokenHash") String tokenHash, @Param("now") Instant now);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
            UPDATE RefreshTokenEntity t
               SET t.revokedAt = :now
             WHERE t.tokenHash = :tokenHash
               AND t.userId = :userId
               AND t.revokedAt IS NULL
            """)
    int revokeActiveTokenByUser(
            @Param("tokenHash") String tokenHash,
            @Param("userId") UUID userId,
            @Param("now") Instant now
    );

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
            UPDATE RefreshTokenEntity t
               SET t.revokedAt = :now
             WHERE t.userId = :userId
               AND t.revokedAt IS NULL
            """)
    int revokeAllActiveByUserId(@Param("userId") UUID userId, @Param("now") Instant now);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
            UPDATE RefreshTokenEntity t
               SET t.revokedAt = :now
             WHERE t.sessionId = :sessionId
               AND t.revokedAt IS NULL
            """)
    int revokeActiveBySessionId(@Param("sessionId") UUID sessionId, @Param("now") Instant now);
}
