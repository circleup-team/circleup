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

    /** Whether two distinct users share membership in at least one group. */
    @Query("""
            SELECT COUNT(first) > 0
            FROM GroupMemberEntity first
            JOIN GroupMemberEntity second ON first.groupId = second.groupId
            WHERE first.userId = :userA
              AND second.userId = :userB
            """)
    boolean existsSharedGroup(@Param("userA") UUID userA, @Param("userB") UUID userB);

    List<GroupMemberEntity> findByGroupId(UUID groupId);

    @Query("""
            SELECT gm.groupId AS groupId, COUNT(gm) AS memberCount
            FROM GroupMemberEntity gm
            WHERE gm.groupId IN :groupIds
            GROUP BY gm.groupId
            """)
    List<GroupMemberCount> countMembersByGroupIds(@Param("groupIds") Collection<UUID> groupIds);

    /** The members who muted the group ({@code group_member_settings}). */
    @Query(nativeQuery = true, value = "SELECT user_id FROM group_member_settings WHERE group_id = :groupId AND muted")
    List<UUID> findUserIdsWhoMuted(@Param("groupId") UUID groupId);

    interface GroupMemberCount {
        UUID getGroupId();

        long getMemberCount();
    }

    /** Peers sharing at least one group with {@code actorId}, ordered newest-active group first. */
    @Query("""
            SELECT peer.userId AS userId, g.id AS groupId, g.name AS groupName
            FROM GroupMemberEntity self
            JOIN GroupMemberEntity peer ON self.groupId = peer.groupId
            JOIN GroupEntity g ON g.id = self.groupId
            WHERE self.userId = :actorId
              AND peer.userId <> :actorId
            ORDER BY g.updatedAt DESC, g.name ASC
            """)
    List<SharedGroupPeer> findSharedGroupPeers(@Param("actorId") UUID actorId);

    interface SharedGroupPeer {
        UUID getUserId();

        UUID getGroupId();

        String getGroupName();
    }
}
