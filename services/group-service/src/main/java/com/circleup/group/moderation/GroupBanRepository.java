package com.circleup.group.moderation;

import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

/**
 * Spring Data JPA repository for {@code group_bans}.
 */
public interface GroupBanRepository extends JpaRepository<GroupBanEntity, GroupBanId> {

    boolean existsByGroupIdAndUserId(UUID groupId, UUID userId);

    List<GroupBanEntity> findByGroupIdOrderByCreatedAtDesc(UUID groupId);

    void deleteByGroupIdAndUserId(UUID groupId, UUID userId);
}
