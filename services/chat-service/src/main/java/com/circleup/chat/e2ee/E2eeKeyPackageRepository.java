package com.circleup.chat.e2ee;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface E2eeKeyPackageRepository extends JpaRepository<E2eeKeyPackageEntity, UUID> {

    long countByDeviceIdAndClaimedAtIsNull(UUID deviceId);

    @Query(nativeQuery = true, value = """
            SELECT *
            FROM e2ee_key_packages
            WHERE device_id = :deviceId AND claimed_at IS NULL
            ORDER BY created_at ASC, id ASC
            LIMIT 1
            FOR UPDATE SKIP LOCKED""")
    Optional<E2eeKeyPackageEntity> findNextUnclaimedForUpdate(UUID deviceId);
}
