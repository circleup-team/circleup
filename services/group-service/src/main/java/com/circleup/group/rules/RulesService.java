package com.circleup.group.rules;

import com.circleup.common.rules.RuleContext;
import com.circleup.common.rules.RuleResolver;
import com.circleup.common.rules.RuleScope;
import com.circleup.common.rules.RuleSet;
import io.grpc.Status;
import java.time.Clock;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Application service managing CircleUp group rules, cache-aside resolution via {@link RuleResolver},
 * cache invalidation, and {@code audit_log} recording.
 */
@Service
public class RulesService {

    static final String ENTITY_TYPE_RULES = "RULES";
    static final String ACTION_RULE_CREATED = "RULE_CREATED";
    static final String ACTION_RULE_UPDATED = "RULE_UPDATED";

    private final RuleRepository ruleRepository;
    private final AuditLogRepository auditLogRepository;
    private final RuleResolver ruleResolver;
    private final RulesCacheInvalidator cacheInvalidator;
    private final Clock clock;

    @Autowired
    public RulesService(
            RuleRepository ruleRepository,
            AuditLogRepository auditLogRepository,
            RuleResolver ruleResolver,
            RulesCacheInvalidator cacheInvalidator
    ) {
        this(ruleRepository, auditLogRepository, ruleResolver, cacheInvalidator, Clock.systemUTC());
    }

    public RulesService(
            RuleRepository ruleRepository,
            AuditLogRepository auditLogRepository,
            RuleResolver ruleResolver,
            RulesCacheInvalidator cacheInvalidator,
            Clock clock
    ) {
        this.ruleRepository = Objects.requireNonNull(ruleRepository, "ruleRepository must not be null");
        this.auditLogRepository = Objects.requireNonNull(auditLogRepository, "auditLogRepository must not be null");
        this.ruleResolver = Objects.requireNonNull(ruleResolver, "ruleResolver must not be null");
        this.cacheInvalidator = Objects.requireNonNull(cacheInvalidator, "cacheInvalidator must not be null");
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
    }

    /**
     * Fetches stored rules for a specific scope and optional scope identifier.
     *
     * @param scope   rule scope
     * @param scopeId scope identifier ({@code null} for {@link RuleScope#GLOBAL})
     * @return stored {@link RuleResponse}
     */
    @Transactional(readOnly = true)
    public RuleResponse getRules(RuleScope scope, String scopeId) {
        String normalizedScopeId = normalizeAndValidateScopeId(scope, scopeId);
        RuleEntity entity = ruleRepository.findRule(scope, normalizedScopeId)
                .orElseThrow(() -> Status.NOT_FOUND
                        .withDescription("Rules not found for scope " + scope
                                + (normalizedScopeId != null ? ":" + normalizedScopeId : ""))
                        .asRuntimeException());
        return RuleResponse.from(entity);
    }

    /**
     * Resolves effective rules using {@code org > region > global} precedence via {@link RuleResolver}
     * (cache hit on Redis, DB fallback on miss).
     *
     * @param orgId    optional organization identifier
     * @param regionId optional region identifier
     * @return effective {@link RuleSet}
     */
    @Transactional(readOnly = true)
    public RuleSet getEffectiveRules(String orgId, String regionId) {
        return ruleResolver.resolve(RuleContext.of(orgId, regionId));
    }

    /**
     * Upserts rules for the target scope, records an {@code audit_log} entry with
     * {@code before_state} and {@code after_state}, and invalidates impacted Redis cache keys.
     *
     * @param scope    rule scope
     * @param scopeId  scope identifier ({@code null} for {@link RuleScope#GLOBAL})
     * @param newRules updated rules payload
     * @param actorId  user identifier performing the update
     * @return persisted {@link RuleResponse}
     */
    @Transactional
    public RuleResponse updateRules(RuleScope scope, String scopeId, RuleSet newRules, UUID actorId) {
        String normalizedScopeId = normalizeAndValidateScopeId(scope, scopeId);
        validateRuleSetForScope(scope, newRules);
        Objects.requireNonNull(actorId, "actorId must not be null");

        Instant now = Instant.now(clock);
        Optional<RuleEntity> existingOpt = ruleRepository.findRule(scope, normalizedScopeId);

        Map<String, Object> beforeState = existingOpt.map(RulesService::toStateSnapshot).orElse(null);
        String action = existingOpt.isPresent() ? ACTION_RULE_UPDATED : ACTION_RULE_CREATED;

        RuleEntity entity;
        if (existingOpt.isPresent()) {
            entity = existingOpt.get();
            entity.applyUpdate(newRules, actorId, now);
        } else {
            entity = new RuleEntity(scope, normalizedScopeId, newRules, 1, actorId);
            entity.setCreatedAt(now);
            entity.setUpdatedAt(now);
        }

        RuleEntity saved = ruleRepository.save(entity);
        Map<String, Object> afterState = toStateSnapshot(saved);

        AuditLogEntity auditLog = new AuditLogEntity(
                actorId,
                action,
                ENTITY_TYPE_RULES,
                saved.getId(),
                beforeState,
                afterState
        );
        auditLogRepository.save(auditLog);

        cacheInvalidator.invalidateScope(scope, normalizedScopeId);
        return RuleResponse.from(saved);
    }

    private static String normalizeAndValidateScopeId(RuleScope scope, String scopeId) {
        if (scope == null) {
            throw new IllegalArgumentException("scope must not be null");
        }
        String trimmed = (scopeId == null || scopeId.isBlank()) ? null : scopeId.trim();
        if (scope == RuleScope.GLOBAL) {
            if (trimmed != null) {
                throw new IllegalArgumentException("scopeId must be null or blank for GLOBAL scope");
            }
            return null;
        }
        if (trimmed == null) {
            throw new IllegalArgumentException("scopeId is required for " + scope + " scope");
        }
        return trimmed;
    }

    private static void validateRuleSetForScope(RuleScope scope, RuleSet rules) {
        if (rules == null) {
            throw new IllegalArgumentException("rules must not be null");
        }
        boolean allNull = rules.minGroupSize() == null
                && rules.maxGroupSize() == null
                && rules.minAge() == null
                && rules.maxAge() == null
                && rules.maxImageMb() == null
                && rules.maxCallUsers() == null;
        if (allNull) {
            throw new IllegalArgumentException("At least one rule field must be specified");
        }
        if (scope == RuleScope.GLOBAL && (rules.minGroupSize() == null
                || rules.maxGroupSize() == null
                || rules.minAge() == null
                || rules.maxAge() == null
                || rules.maxImageMb() == null
                || rules.maxCallUsers() == null)) {
            throw new IllegalArgumentException("All rule fields are required when updating GLOBAL scope");
        }
    }

    private static Map<String, Object> toStateSnapshot(RuleEntity entity) {
        Map<String, Object> snapshot = new LinkedHashMap<>();
        snapshot.put("scope", entity.getScope().name());
        snapshot.put("scopeId", entity.getScopeId());
        snapshot.put("version", entity.getVersion());
        snapshot.put("rules", toRuleMap(entity.getRules()));
        return snapshot;
    }

    private static Map<String, Object> toRuleMap(RuleSet rules) {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("minGroupSize", rules.minGroupSize());
        map.put("maxGroupSize", rules.maxGroupSize());
        map.put("minAge", rules.minAge());
        map.put("maxAge", rules.maxAge());
        map.put("maxImageMb", rules.maxImageMb());
        map.put("maxCallUsers", rules.maxCallUsers());
        return map;
    }
}
