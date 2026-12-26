package com.circleup.group.rules;

import com.circleup.common.rules.RuleScope;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

/**
 * Spring Data JPA repository for the {@code rules} table.
 */
public interface RuleRepository extends JpaRepository<RuleEntity, UUID> {

    Optional<RuleEntity> findByScopeAndScopeId(RuleScope scope, String scopeId);

    Optional<RuleEntity> findByScopeAndScopeIdIsNull(RuleScope scope);

    List<RuleEntity> findAllByScope(RuleScope scope);

    /**
     * Finds a rule row handling {@code NULL scope_id} for {@link RuleScope#GLOBAL}.
     *
     * @param scope   rule scope
     * @param scopeId scope identifier (ignored when {@code scope == GLOBAL})
     * @return matching {@link RuleEntity}, if present
     */
    default Optional<RuleEntity> findRule(RuleScope scope, String scopeId) {
        if (scope == RuleScope.GLOBAL || scopeId == null) {
            return findByScopeAndScopeIdIsNull(scope);
        }
        return findByScopeAndScopeId(scope, scopeId);
    }
}
