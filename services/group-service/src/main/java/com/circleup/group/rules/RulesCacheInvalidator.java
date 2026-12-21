package com.circleup.group.rules;

import com.circleup.common.rules.RuleScope;

/**
 * Cache invalidation strategy for scope-based rule updates.
 */
@FunctionalInterface
public interface RulesCacheInvalidator {

    /**
     * Invalidates all cached effective-rule entries impacted by a change at the given scope.
     *
     * @param scope   updated rule scope
     * @param scopeId scope identifier ({@code null} for {@link RuleScope#GLOBAL})
     */
    void invalidateScope(RuleScope scope, String scopeId);
}
