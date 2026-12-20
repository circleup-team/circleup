package com.circleup.auth.rules;

import com.circleup.common.rules.RuleScope;
import com.circleup.common.rules.RuleSet;
import com.circleup.common.rules.RuleSource;
import java.util.Objects;
import java.util.Optional;
import org.springframework.stereotype.Component;

/**
 * Adapts {@link AuthRuleRepository} to Person A's shared {@link RuleSource} interface so
 * {@link com.circleup.common.rules.RuleResolver} handles {@code ORG -> REGION -> GLOBAL} merging.
 */
@Component
public class AuthRuleSource implements RuleSource {

    public static final String GLOBAL_SCOPE_ID = "GLOBAL";

    private final AuthRuleRepository authRuleRepository;

    public AuthRuleSource(AuthRuleRepository authRuleRepository) {
        this.authRuleRepository = Objects.requireNonNull(authRuleRepository, "authRuleRepository must not be null");
    }

    @Override
    public Optional<RuleSet> findByScope(RuleScope scope, String scopeId) {
        Objects.requireNonNull(scope, "scope must not be null");
        String lookupScopeId = normalizeLookupScopeId(scope, scopeId);
        if (lookupScopeId == null) {
            return Optional.empty();
        }
        return authRuleRepository.findByScopeAndScopeId(scope, lookupScopeId)
                .map(entity -> RuleSet.builder()
                        .minAge(entity.getMinAge())
                        .maxAge(entity.getMaxAge())
                        .build());
    }

    static String normalizeLookupScopeId(RuleScope scope, String scopeId) {
        if (scope == RuleScope.GLOBAL) {
            return GLOBAL_SCOPE_ID;
        }
        if (scopeId == null || scopeId.isBlank()) {
            return null;
        }
        return scopeId.trim();
    }
}

