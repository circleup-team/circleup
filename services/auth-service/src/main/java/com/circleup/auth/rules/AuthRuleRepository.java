package com.circleup.auth.rules;

import com.circleup.common.rules.RuleScope;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

/**
 * Repository for Auth Service scope rules in {@code auth_db.rules}.
 */
public interface AuthRuleRepository extends JpaRepository<AuthRuleEntity, UUID> {

    Optional<AuthRuleEntity> findByScopeAndScopeId(RuleScope scope, String scopeId);

    List<AuthRuleEntity> findAllByOrderByScopeAscScopeIdAsc();
}

