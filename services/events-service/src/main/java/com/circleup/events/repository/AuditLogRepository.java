package com.circleup.events.repository;

import com.circleup.events.entity.AuditLogEntity;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface AuditLogRepository extends JpaRepository<AuditLogEntity, UUID> {

    List<AuditLogEntity> findByTargetScopeAndTargetScopeIdOrderByCreatedAtDesc(
            String targetScope,
            String targetScopeId
    );
}
