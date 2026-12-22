package com.circleup.location.repository;

import com.circleup.location.entity.LocationShareEntity;
import com.circleup.location.entity.ShareType;
import java.time.Instant;
import java.util.Optional;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface LocationShareRepository extends JpaRepository<LocationShareEntity, UUID> {
    Optional<LocationShareEntity> findByIdAndUserId(UUID id, UUID userId);
    List<LocationShareEntity> findByGroupIdAndActiveTrue(UUID groupId);
    List<LocationShareEntity> findByUserIdAndActiveTrue(UUID userId);
    List<LocationShareEntity> findByTypeAndActiveTrueAndExpiresAtLessThanEqual(ShareType type, Instant cutoff);
}
