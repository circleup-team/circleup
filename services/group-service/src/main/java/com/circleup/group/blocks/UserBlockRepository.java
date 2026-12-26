package com.circleup.group.blocks;

import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

/**
 * Spring Data JPA repository for {@code user_blocks}.
 */
public interface UserBlockRepository extends JpaRepository<UserBlockEntity, UserBlockId> {

    List<UserBlockEntity> findByIdBlockerIdOrderByCreatedAtDesc(UUID blockerId);

    boolean existsByIdBlockerIdAndIdBlockedId(UUID blockerId, UUID blockedId);

    void deleteByIdBlockerIdAndIdBlockedId(UUID blockerId, UUID blockedId);
}
