package com.circleup.auth.repository;

import com.circleup.auth.entity.AuthAuditLogEntity;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

/**
 * Repository for {@link AuthAuditLogEntity} persistence in {@code auth_db}.
 */
public interface AuthAuditLogRepository extends JpaRepository<AuthAuditLogEntity, UUID> {

    List<AuthAuditLogEntity> findByTargetScopeAndTargetScopeIdOrderByCreatedAtDesc(
            String targetScope,
            String targetScopeId
    );
}

