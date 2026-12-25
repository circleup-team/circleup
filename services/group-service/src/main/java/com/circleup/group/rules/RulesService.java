package com.circleup.group.rules;

import com.circleup.common.rules.RuleContext;
import com.circleup.common.rules.RuleResolver;
import com.circleup.common.rules.RuleScope;
import com.circleup.common.rules.RuleSet;
import io.grpc.Status;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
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
    public static final Duration DEFAULT_MIN_ACCOUNT_AGE = Duration.ofHours(24);
    public static final int DEFAULT_MAX_GROUPS_PER_USER = 20;

    private final RuleRepository ruleRepository;
    private final AuditLogRepository auditLogRepository;
    private final RuleResolver ruleResolver;
    private final RulesCacheInvalidator cacheInvalidator;
    private final Clock clock;
    private final Duration minAccountAge;
    private final int maxGroupsPerUser;

    @Autowired
    public RulesService(
            RuleRepository ruleRepository,
            AuditLogRepository auditLogRepository,
            RuleResolver ruleResolver,
            RulesCacheInvalidator cacheInvalidator,
            @Value("${circleup.rules.min-account-age:PT24H}") Duration minAccountAge,
            @Value("${circleup.rules.max-groups-per-user:20}") int maxGroupsPerUser
    ) {
        this(
                ruleRepository,
                auditLogRepository,
                ruleResolver,
                cacheInvalidator,
                Clock.systemUTC(),
                minAccountAge,
                maxGroupsPerUser
        );
    }

    public RulesService(
            RuleRepository ruleRepository,
            AuditLogRepository auditLogRepository,
            RuleResolver ruleResolver,
            RulesCacheInvalidator cacheInvalidator
    ) {
        this(
                ruleRepository,
                auditLogRepository,
                ruleResolver,
                cacheInvalidator,
                Clock.systemUTC(),
                DEFAULT_MIN_ACCOUNT_AGE,
                DEFAULT_MAX_GROUPS_PER_USER
        );
    }

    public RulesService(
            RuleRepository ruleRepository,
            AuditLogRepository auditLogRepository,
            RuleResolver ruleResolver,
            RulesCacheInvalidator cacheInvalidator,
            Clock clock
    ) {
        this(
                ruleRepository,
                auditLogRepository,
                ruleResolver,
                cacheInvalidator,
                clock,
                DEFAULT_MIN_ACCOUNT_AGE,
                DEFAULT_MAX_GROUPS_PER_USER
        );
    }

    public RulesService(
            RuleRepository ruleRepository,
            AuditLogRepository auditLogRepository,
            RuleResolver ruleResolver,
            RulesCacheInvalidator cacheInvalidator,
            Clock clock,
            Duration minAccountAge,
            int maxGroupsPerUser
    ) {
        this.ruleRepository = Objects.requireNonNull(ruleRepository, "ruleRepository must not be null");
        this.auditLogRepository = Objects.requireNonNull(auditLogRepository, "auditLogRepository must not be null");
        this.ruleResolver = Objects.requireNonNull(ruleResolver, "ruleResolver must not be null");
        this.cacheInvalidator = Objects.requireNonNull(cacheInvalidator, "cacheInvalidator must not be null");
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
        this.minAccountAge = Objects.requireNonNull(minAccountAge, "minAccountAge must not be null");
        if (minAccountAge.isNegative()) {
            throw new IllegalArgumentException("minAccountAge must not be negative");
        }
        if (maxGroupsPerUser < 1) {
            throw new IllegalArgumentException("maxGroupsPerUser must be >= 1");
        }
        this.maxGroupsPerUser = maxGroupsPerUser;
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
     * Resolves effective group join eligibility rules combining {@link #getEffectiveRules(String, String)}
     * ({@code maxGroupSize}) with configured account-age and per-user group limits.
     */
    @Transactional(readOnly = true)
    public GroupJoinRules getEffectiveJoinRules(String orgId, String regionId) {
        RuleSet effective = getEffectiveRules(orgId, regionId);
        int maxGroupSize = effective.maxGroupSize() != null
                ? effective.maxGroupSize()
                : RuleSet.DEFAULT.maxGroupSize();
        return new GroupJoinRules(maxGroupSize, minAccountAge, maxGroupsPerUser);
    }

    /**
     * Effective join eligibility constraints evaluated when accepting a group invite.
     */
    public record GroupJoinRules(int maxGroupSize, Duration minAccountAge, int maxGroupsPerUser) {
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
        validateMergedEffectiveRules(scope, normalizedScopeId, newRules);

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

    /**
     * Ensures the candidate rule set stays consistent (`min <= max`) when merged with every wider
     * inherited scope and any existing narrower overrides that could inherit from it.
     */
    private void validateMergedEffectiveRules(RuleScope scope, String normalizedScopeId, RuleSet newRules) {
        RuleSet effectiveGlobal = scope == RuleScope.GLOBAL
                ? newRules
                : ruleRepository.findRule(RuleScope.GLOBAL, null)
                        .map(RuleEntity::getRules)
                        .orElse(RuleSet.DEFAULT);

        switch (scope) {
            case GLOBAL -> {
                List<RuleEntity> regionRows = safeList(ruleRepository.findAllByScope(RuleScope.REGION));
                List<RuleEntity> orgRows = safeList(ruleRepository.findAllByScope(RuleScope.ORG));
                for (RuleEntity region : regionRows) {
                    mergeOrThrow(
                            null,
                            region.getRules(),
                            newRules,
                            "GLOBAL update conflicts with existing " + formatScope(RuleScope.REGION, region.getScopeId())
                    );
                }
                for (RuleEntity org : orgRows) {
                    String orgLabel = formatScope(RuleScope.ORG, org.getScopeId());
                    mergeOrThrow(
                            org.getRules(),
                            null,
                            newRules,
                            "GLOBAL update conflicts with existing " + orgLabel
                    );
                    for (RuleEntity region : regionRows) {
                        mergeOrThrow(
                                org.getRules(),
                                region.getRules(),
                                newRules,
                                "GLOBAL update conflicts with existing " + orgLabel
                                        + " and " + formatScope(RuleScope.REGION, region.getScopeId())
                        );
                    }
                }
            }
            case REGION -> {
                String regionLabel = formatScope(RuleScope.REGION, normalizedScopeId);
                mergeOrThrow(
                        null,
                        newRules,
                        effectiveGlobal,
                        regionLabel + " rules conflict with GLOBAL defaults"
                );
                for (RuleEntity org : safeList(ruleRepository.findAllByScope(RuleScope.ORG))) {
                    mergeOrThrow(
                            org.getRules(),
                            newRules,
                            effectiveGlobal,
                            regionLabel + " update conflicts with existing "
                                    + formatScope(RuleScope.ORG, org.getScopeId())
                    );
                }
            }
            case ORG -> {
                String orgLabel = formatScope(RuleScope.ORG, normalizedScopeId);
                mergeOrThrow(
                        newRules,
                        null,
                        effectiveGlobal,
                        orgLabel + " rules conflict with GLOBAL defaults"
                );
                // ORG rows do not specify a region, so validate against every existing REGION row.
                for (RuleEntity region : safeList(ruleRepository.findAllByScope(RuleScope.REGION))) {
                    mergeOrThrow(
                            newRules,
                            region.getRules(),
                            effectiveGlobal,
                            orgLabel + " rules conflict with existing "
                                    + formatScope(RuleScope.REGION, region.getScopeId())
                    );
                }
            }
        }
    }

    private static void mergeOrThrow(
            RuleSet orgRules,
            RuleSet regionRules,
            RuleSet globalRules,
            String context
    ) {
        try {
            RuleResolver.merge(orgRules, regionRules, globalRules, RuleSet.DEFAULT);
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException(context + ": " + ex.getMessage(), ex);
        }
    }

    private static List<RuleEntity> safeList(List<RuleEntity> rows) {
        return rows != null ? rows : List.of();
    }

    private static String formatScope(RuleScope scope, String scopeId) {
        return scopeId != null ? scope.name() + ":" + scopeId : scope.name();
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
