package com.circleup.group.invites;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/**
 * Spring Data JPA repository for the {@code invites} table.
 */
public interface InviteRepository extends JpaRepository<InviteEntity, UUID> {

    Optional<InviteEntity> findByToken(String token);

    Optional<InviteEntity> findByIdAndGroupId(UUID id, UUID groupId);

    Page<InviteEntity> findByGroupId(UUID groupId, Pageable pageable);

    Page<InviteEntity> findByGroupIdAndStatus(UUID groupId, InviteStatus status, Pageable pageable);

    Page<InviteEntity> findByGroupIdAndStatusAndExpiresAtAfter(
            UUID groupId,
            InviteStatus status,
            Instant now,
            Pageable pageable
    );

    @Query("""
            SELECT i FROM InviteEntity i
            WHERE i.groupId = :groupId
              AND (i.status = com.circleup.group.invites.InviteStatus.EXPIRED
                   OR (i.status = com.circleup.group.invites.InviteStatus.PENDING AND i.expiresAt <= :now))
            """)
    Page<InviteEntity> findExpiredByGroupId(
            @Param("groupId") UUID groupId,
            @Param("now") Instant now,
            Pageable pageable
    );

    Page<InviteEntity> findByInviteeUserId(UUID inviteeUserId, Pageable pageable);

    Page<InviteEntity> findByInviteeUserIdAndStatus(UUID inviteeUserId, InviteStatus status, Pageable pageable);

    Page<InviteEntity> findByInviteeUserIdAndStatusAndExpiresAtAfter(
            UUID inviteeUserId,
            InviteStatus status,
            Instant now,
            Pageable pageable
    );

    @Query("""
            SELECT i FROM InviteEntity i
            WHERE i.inviteeUserId = :inviteeUserId
              AND (i.status = com.circleup.group.invites.InviteStatus.EXPIRED
                   OR (i.status = com.circleup.group.invites.InviteStatus.PENDING AND i.expiresAt <= :now))
            """)
    Page<InviteEntity> findExpiredByInviteeUserId(
            @Param("inviteeUserId") UUID inviteeUserId,
            @Param("now") Instant now,
            Pageable pageable
    );
}
