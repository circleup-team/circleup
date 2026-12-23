package com.circleup.group.group;

import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/**
 * Spring Data JPA repository for the {@code groups} table.
 */
public interface GroupRepository extends JpaRepository<GroupEntity, UUID> {

    @Query("""
            SELECT g FROM GroupEntity g
            JOIN GroupMemberEntity gm ON gm.groupId = g.id
            WHERE gm.userId = :userId
            """)
    Page<GroupEntity> findAllByMemberUserId(@Param("userId") UUID userId, Pageable pageable);

    @Query("""
            SELECT g FROM GroupEntity g
            JOIN GroupMemberEntity gm ON gm.groupId = g.id
            WHERE gm.userId = :userId
              AND LOWER(g.name) LIKE :searchPattern ESCAPE '\\'
            """)
    Page<GroupEntity> findAllByMemberUserIdAndNameLike(
            @Param("userId") UUID userId,
            @Param("searchPattern") String searchPattern,
            Pageable pageable
    );

    Page<GroupEntity> findAllByFrozen(boolean frozen, Pageable pageable);

    @Query("""
            SELECT g FROM GroupEntity g
            WHERE LOWER(g.name) LIKE :searchPattern ESCAPE '\\'
            """)
    Page<GroupEntity> searchAllByNameLike(@Param("searchPattern") String searchPattern, Pageable pageable);

    @Query("""
            SELECT g FROM GroupEntity g
            WHERE g.frozen = :frozen
              AND LOWER(g.name) LIKE :searchPattern ESCAPE '\\'
            """)
    Page<GroupEntity> searchAllByFrozenAndNameLike(
            @Param("frozen") boolean frozen,
            @Param("searchPattern") String searchPattern,
            Pageable pageable
    );
}
