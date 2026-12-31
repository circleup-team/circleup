package com.circleup.chat.e2ee;

import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface E2eeKeyBackupRepository extends JpaRepository<E2eeKeyBackupEntity, UUID> {
}
