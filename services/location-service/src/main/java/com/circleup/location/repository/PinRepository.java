package com.circleup.location.repository;

import com.circleup.location.entity.PinEntity;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface PinRepository extends JpaRepository<PinEntity, UUID> {
    List<PinEntity> findByShareGroupIdAndShareActiveTrue(UUID groupId);
}
