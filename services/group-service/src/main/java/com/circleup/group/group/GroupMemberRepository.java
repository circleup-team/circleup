package com.circleup.group.group;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/**
 * Spring Data JPA repository for the {@code group_members} table.
 */
public interface GroupMemberRepository extends JpaRepository<GroupMemberEntity, GroupMemberId> {

    long countByGroupId(UUID groupId);

    long countByUserId(UUID userId);

    Optional<GroupMemberEntity> findByGroupIdAndUserId(UUID groupId, UUID userId);

    boolean existsByGroupIdAndUserId(UUID groupId, UUID userId);

    List<GroupMemberEntity> findByGroupId(UUID groupId);

    @Query("""
            SELECT gm.groupId AS groupId, COUNT(gm) AS memberCount
            FROM GroupMemberEntity gm
            WHERE gm.groupId IN :groupIds
            GROUP BY gm.groupId
            """)
    List<GroupMemberCount> countMembersByGroupIds(@Param("groupIds") Collection<UUID> groupIds);

    interface GroupMemberCount {
        UUID getGroupId();

        long getMemberCount();
    }
}
