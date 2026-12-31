package com.circleup.group.moderation;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

/**
 * Spring Data JPA repository for {@code group_join_requests}.
 */
public interface GroupJoinRequestRepository extends JpaRepository<GroupJoinRequestEntity, UUID> {

    Optional<GroupJoinRequestEntity> findByGroupIdAndUserIdAndStatus(
            UUID groupId,
            UUID userId,
            GroupJoinRequestStatus status
    );

    Optional<GroupJoinRequestEntity> findByIdAndGroupId(UUID id, UUID groupId);

    List<GroupJoinRequestEntity> findByGroupIdAndStatusOrderByCreatedAtAsc(
            UUID groupId,
            GroupJoinRequestStatus status
    );
}
