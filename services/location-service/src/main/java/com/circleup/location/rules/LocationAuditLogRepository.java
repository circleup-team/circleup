package com.circleup.location.rules;

import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface LocationAuditLogRepository extends JpaRepository<LocationAuditLogEntity, UUID> {}
