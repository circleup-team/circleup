package com.circleup.location.repository;

import com.circleup.location.entity.LocationShareEntity;
import com.circleup.location.entity.ShareType;
import java.time.Instant;
import java.util.Optional;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface LocationShareRepository extends JpaRepository<LocationShareEntity, UUID> {
    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    Optional<LocationShareEntity> findByIdAndUserIdAndType(UUID id, UUID user, ShareType type);

    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    Optional<LocationShareEntity> findByIdAndType(UUID id, ShareType type);

    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    Optional<LocationShareEntity> findByUserIdAndGroupIdAndTypeAndActiveTrue(UUID user, UUID group, ShareType type);

    @org.springframework.data.jpa.repository.Query(value = """
            SELECT * FROM location_shares WHERE active AND type='LIVE' AND expires_at <= ?1
            ORDER BY expires_at, id LIMIT 100 FOR UPDATE SKIP LOCKED
            """, nativeQuery = true)
    List<LocationShareEntity> lockExpired(Instant cutoff);

    Optional<LocationShareEntity> findByIdAndUserId(UUID id, UUID userId);
    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    List<LocationShareEntity> findByGroupIdAndActiveTrueOrderById(UUID groupId);

    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    List<LocationShareEntity> findByActiveTrueOrderById();

    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_READ)
    @org.springframework.data.jpa.repository.Query(
            "select s from LocationShareEntity s where s.groupId = ?1 and s.active = true order by s.id")
    List<LocationShareEntity> findByGroupIdAndActiveTrue(UUID groupId);

    /** Active shares of a group, locked so the expiry job cannot end the same row at the same time. */
    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    @org.springframework.data.jpa.repository.Query(
            "SELECT s FROM LocationShareEntity s WHERE s.groupId = ?1 AND s.active = true ORDER BY s.id")
    List<LocationShareEntity> lockActiveByGroup(UUID groupId);
    List<LocationShareEntity> findByUserIdAndActiveTrue(UUID userId);
    List<LocationShareEntity> findByTypeAndActiveTrueAndExpiresAtLessThanEqual(ShareType type, Instant cutoff);
}
