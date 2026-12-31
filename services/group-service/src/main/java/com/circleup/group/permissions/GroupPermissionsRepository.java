package com.circleup.group.permissions;

import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

/**
 * Spring Data JPA repository for {@code group_permissions}.
 */
public interface GroupPermissionsRepository extends JpaRepository<GroupPermissionsEntity, UUID> {
}
