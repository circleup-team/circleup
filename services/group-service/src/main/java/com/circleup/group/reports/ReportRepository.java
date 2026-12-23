package com.circleup.group.reports;

import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/**
 * Spring Data JPA repository for the {@code reports} table.
 */
public interface ReportRepository extends JpaRepository<ReportEntity, UUID> {

    Page<ReportEntity> findByReporterIdOrderByCreatedAtDesc(UUID reporterId, Pageable pageable);

    Page<ReportEntity> findByStatusOrderByCreatedAtDesc(ReportStatus status, Pageable pageable);

    Page<ReportEntity> findByGroupIdOrderByCreatedAtDesc(UUID groupId, Pageable pageable);

    Page<ReportEntity> findByStatusAndGroupIdOrderByCreatedAtDesc(
            ReportStatus status,
            UUID groupId,
            Pageable pageable
    );

    Page<ReportEntity> findAllByOrderByCreatedAtDesc(Pageable pageable);

    long countByGroupIdAndStatus(UUID groupId, ReportStatus status);

    @Query("""
            SELECT r.groupId AS groupId, COUNT(r) AS reportCount
            FROM ReportEntity r
            WHERE r.groupId IN :groupIds
              AND r.status = :status
            GROUP BY r.groupId
            """)
    List<GroupReportCount> countByGroupIdsAndStatus(
            @Param("groupIds") Collection<UUID> groupIds,
            @Param("status") ReportStatus status
    );

    interface GroupReportCount {
        UUID getGroupId();

        long getReportCount();
    }
}
