package com.circleup.chat.e2ee;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface E2eeDeviceRepository extends JpaRepository<E2eeDeviceEntity, UUID> {

    List<E2eeDeviceEntity> findByUserIdAndRevokedAtIsNullOrderByCreatedAtAsc(UUID userId);

    List<E2eeDeviceEntity> findByUserIdInAndRevokedAtIsNullOrderByCreatedAtAsc(Collection<UUID> userIds);

    Optional<E2eeDeviceEntity> findByDeviceIdAndUserId(UUID deviceId, UUID userId);

    Optional<E2eeDeviceEntity> findByDeviceIdAndUserIdAndRevokedAtIsNull(UUID deviceId, UUID userId);
}
