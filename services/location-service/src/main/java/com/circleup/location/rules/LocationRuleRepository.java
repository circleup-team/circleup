package com.circleup.location.rules;

import com.circleup.common.rules.RuleScope;
import jakarta.persistence.LockModeType;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;

public interface LocationRuleRepository extends JpaRepository<LocationRuleEntity, UUID> {
    List<LocationRuleEntity> findAllByOrderByScopeAscScopeIdAsc();
    Optional<LocationRuleEntity> findByScopeAndScopeId(RuleScope scope, String scopeId);

    @Query("""
            select r from LocationRuleEntity r where
               (r.scope = GLOBAL and r.scopeId = 'GLOBAL')
            or (r.scope = REGION and r.scopeId = ?1)
            or (r.scope = ORG and r.scopeId = ?2)
            """)
    List<LocationRuleEntity> findApplicable(String region, String orgId);

    // The seed row also coordinates fills for scopes that do not exist yet.
    @Lock(LockModeType.PESSIMISTIC_READ)
    LocationRuleEntity findSharedByScope(RuleScope scope);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    LocationRuleEntity findExclusiveByScope(RuleScope scope);
}
