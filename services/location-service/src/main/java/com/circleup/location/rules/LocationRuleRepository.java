package com.circleup.location.rules;

import com.circleup.common.rules.RuleScope;
import jakarta.persistence.LockModeType;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;

public interface LocationRuleRepository extends JpaRepository<LocationRuleEntity, UUID> {
    List<LocationRuleEntity> findAllByOrderByScopeAscScopeIdAsc();
    Optional<LocationRuleEntity> findByScopeAndScopeId(RuleScope scope, String scopeId);

    // The seed row also coordinates fills for scopes that do not exist yet.
    @Lock(LockModeType.PESSIMISTIC_READ)
    LocationRuleEntity findSharedByScope(RuleScope scope);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    LocationRuleEntity findExclusiveByScope(RuleScope scope);
}
