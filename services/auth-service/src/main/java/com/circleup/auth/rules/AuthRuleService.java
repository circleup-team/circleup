package com.circleup.auth.rules;

import com.circleup.auth.entity.AuthAuditLogEntity;
import com.circleup.auth.exception.AuthRuleViolationException;
import com.circleup.auth.repository.AuthAuditLogRepository;
import com.circleup.common.rules.RuleContext;
import com.circleup.common.rules.RuleResolver;
import com.circleup.common.rules.RuleScope;
import com.circleup.common.rules.RuleSet;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.Period;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

/**
 * Service owning Auth rules ({@code R-AUTH-1} registration age and {@code R-AUTH-2}
 * registration enabled), {@code ORG -> REGION -> GLOBAL} resolution via {@link RuleResolver},
 * Redis caching/after-commit invalidation, and {@code audit_log} persistence.
 */
@Service
public class AuthRuleService {

    public static final String ACTION_RULES_UPDATED = "AUTH_RULES_UPDATED";
    public static final String CODE_AGE_NOT_ALLOWED = "AGE_NOT_ALLOWED";
    public static final String CODE_FEATURE_DISABLED = "FEATURE_DISABLED";
    public static final int DEFAULT_MIN_AGE = 13;
    public static final int DEFAULT_MAX_AGE = 100;
    public static final boolean DEFAULT_REGISTRATION_ENABLED = true;

    private final AuthRuleRepository authRuleRepository;
    private final AuthAuditLogRepository auditLogRepository;
    private final RuleResolver ruleResolver;
    private final AuthRuleCache authRuleCache;
    private final Clock clock;
    private final ObjectMapper objectMapper;

    public AuthRuleService(
            AuthRuleRepository authRuleRepository,
            AuthAuditLogRepository auditLogRepository,
            RuleResolver ruleResolver,
            AuthRuleCache authRuleCache,
            Clock clock
    ) {
        this.authRuleRepository = Objects.requireNonNull(authRuleRepository, "authRuleRepository must not be null");
        this.auditLogRepository = Objects.requireNonNull(auditLogRepository, "auditLogRepository must not be null");
        this.ruleResolver = Objects.requireNonNull(ruleResolver, "ruleResolver must not be null");
        this.authRuleCache = Objects.requireNonNull(authRuleCache, "authRuleCache must not be null");
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
        this.objectMapper = JsonMapper.builder().build();
    }

    /**
     * Lists all configured Auth rule rows across {@code GLOBAL}, {@code REGION}, and {@code ORG}.
     */
    @Transactional(readOnly = true)
    public AuthRulesListResponse listAllRules() {
        List<AuthRuleDto> items = authRuleRepository.findAllByOrderByScopeAscScopeIdAsc()
                .stream()
                .map(AuthRuleDto::from)
                .toList();
        return new AuthRulesListResponse(items, items.size());
    }

    /**
     * Creates or updates an Auth rule override for a scope, records an {@code audit_log} entry,
     * and invalidates direct plus inherited Redis cache entries only after the transaction commits.
     */
    @Transactional
    public AuthRuleDto updateRule(
            UUID actorId,
            String rawScope,
            String rawScopeId,
            UpdateAuthRulesRequest request
    ) {
        Objects.requireNonNull(actorId, "actorId must not be null");
        Objects.requireNonNull(request, "request must not be null");

        RuleScope scope = parseScope(rawScope);
        String scopeId = normalizeAndValidateScopeId(scope, rawScopeId);
        validateRuleValues(scope, request);

        Instant now = Instant.now(clock);
        Optional<AuthRuleEntity> existingOpt = authRuleRepository.findByScopeAndScopeId(scope, scopeId);
        String oldValueJson = existingOpt.map(this::serializeRuleState).orElse(null);

        AuthRuleEntity entity = existingOpt.orElseGet(AuthRuleEntity::new);
        entity.setScope(scope);
        entity.setScopeId(scopeId);
        entity.setMinAge(request.minAge());
        entity.setMaxAge(request.maxAge());
        entity.setRegistrationEnabled(request.registrationEnabled());
        entity.setUpdatedBy(actorId);
        entity.setUpdatedAt(now);

        AuthRuleEntity saved = authRuleRepository.saveAndFlush(entity);

        AuthAuditLogEntity auditLog = new AuthAuditLogEntity();
        auditLog.setActorId(actorId);
        auditLog.setAction(ACTION_RULES_UPDATED);
        auditLog.setTargetScope(scope.name());
        auditLog.setTargetScopeId(scopeId);
        auditLog.setOldValue(oldValueJson);
        auditLog.setNewValue(serializeRuleState(saved));
        auditLog.setCreatedAt(now);
        auditLogRepository.saveAndFlush(auditLog);

        invalidateAfterCommit(scope, scopeId);
        return AuthRuleDto.from(saved);
    }

    /**
     * Resolves effective Auth rules for {@code (orgId, region)} using {@code ORG -> REGION -> GLOBAL}
     * precedence, skipping {@code ORG} when {@code orgId} is absent. Prevents concurrent writes from
     * leaving stale cache entries behind.
     */
    @Transactional(readOnly = true)
    public EffectiveAuthRulesResponse getEffectiveRules(String orgId, String region) {
        String normalizedOrgId = normalizeOptional(orgId);
        String normalizedRegion = normalizeOptional(region);

        Optional<EffectiveAuthRulesResponse> cached = authRuleCache.getEffective(normalizedOrgId, normalizedRegion);
        if (cached.isPresent()) {
            return cached.get();
        }

        String readEpochToken = authRuleCache.currentEpochToken();
        EffectiveAuthRulesResponse resolved = resolveFromDatabase(normalizedOrgId, normalizedRegion);
        if (!authRuleCache.putEffectiveIfUnchanged(resolved, readEpochToken)) {
            // An admin update committed while this read was in flight; re-read fresh committed DB state once.
            String retryEpochToken = authRuleCache.currentEpochToken();
            resolved = resolveFromDatabase(normalizedOrgId, normalizedRegion);
            authRuleCache.putEffectiveIfUnchanged(resolved, retryEpochToken);
        }
        return resolved;
    }

    private EffectiveAuthRulesResponse resolveFromDatabase(String normalizedOrgId, String normalizedRegion) {
        RuleContext context = RuleContext.of(normalizedOrgId, normalizedRegion);
        RuleSet resolvedSet = ruleResolver.resolve(context);
        int minAge = resolvedSet.minAge() != null ? resolvedSet.minAge() : DEFAULT_MIN_AGE;
        int maxAge = resolvedSet.maxAge() != null ? resolvedSet.maxAge() : DEFAULT_MAX_AGE;
        boolean registrationEnabled = resolveRegistrationEnabled(normalizedOrgId, normalizedRegion);
        return new EffectiveAuthRulesResponse(
                minAge,
                maxAge,
                registrationEnabled,
                normalizedOrgId,
                normalizedRegion
        );
    }

    private void invalidateAfterCommit(RuleScope scope, String scopeId) {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    authRuleCache.invalidateForScope(scope, scopeId);
                }
            });
        } else {
            authRuleCache.invalidateForScope(scope, scopeId);
        }
    }

    /**
     * Enforces {@code R-AUTH-2} (registration enabled) and {@code R-AUTH-1} (inclusive age range)
     * in the service layer using the caller's effective rules.
     */
    @Transactional(readOnly = true)
    public EffectiveAuthRulesResponse validateRegistrationEligibility(
            LocalDate dateOfBirth,
            String orgId,
            String region
    ) {
        return validateRegistrationEligibility(dateOfBirth, LocalDate.now(clock), orgId, region);
    }

    /**
     * Deterministic overload allowing unit/service tests to supply a fixed reference date.
     */
    @Transactional(readOnly = true)
    public EffectiveAuthRulesResponse validateRegistrationEligibility(
            LocalDate dateOfBirth,
            LocalDate referenceDate,
            String orgId,
            String region
    ) {
        if (dateOfBirth == null) {
            throw new IllegalArgumentException("dateOfBirth must not be null");
        }
        Objects.requireNonNull(referenceDate, "referenceDate must not be null");
        if (dateOfBirth.isAfter(referenceDate)) {
            throw new IllegalArgumentException("dateOfBirth must not be in the future");
        }
        EffectiveAuthRulesResponse effective = getEffectiveRules(orgId, region);
        enforceRegistrationRules(Period.between(dateOfBirth, referenceDate).getYears(), effective);
        return effective;
    }

    /**
     * Enforces {@code R-AUTH-2} and {@code R-AUTH-1} directly against an integer age in years.
     */
    @Transactional(readOnly = true)
    public EffectiveAuthRulesResponse validateRegistrationAge(int ageYears, String orgId, String region) {
        EffectiveAuthRulesResponse effective = getEffectiveRules(orgId, region);
        enforceRegistrationRules(ageYears, effective);
        return effective;
    }

    private void enforceRegistrationRules(int ageYears, EffectiveAuthRulesResponse effective) {
        if (!effective.registrationEnabled()) {
            throw new AuthRuleViolationException(
                    HttpStatus.valueOf(422),
                    CODE_FEATURE_DISABLED,
                    "New user registration is currently disabled"
            );
        }
        if (ageYears < effective.minAge() || ageYears > effective.maxAge()) {
            throw new AuthRuleViolationException(
                    HttpStatus.valueOf(422),
                    CODE_AGE_NOT_ALLOWED,
                    "User age " + ageYears + " is outside the allowed registration range ["
                            + effective.minAge() + ", " + effective.maxAge() + "]"
            );
        }
    }

    private boolean resolveRegistrationEnabled(String orgId, String region) {
        if (orgId != null) {
            Optional<Boolean> orgEnabled = authRuleRepository
                    .findByScopeAndScopeId(RuleScope.ORG, orgId)
                    .map(AuthRuleEntity::getRegistrationEnabled);
            if (orgEnabled.isPresent()) {
                return orgEnabled.get();
            }
        }
        if (region != null) {
            Optional<Boolean> regionEnabled = authRuleRepository
                    .findByScopeAndScopeId(RuleScope.REGION, region)
                    .map(AuthRuleEntity::getRegistrationEnabled);
            if (regionEnabled.isPresent()) {
                return regionEnabled.get();
            }
        }
        return authRuleRepository
                .findByScopeAndScopeId(RuleScope.GLOBAL, AuthRuleSource.GLOBAL_SCOPE_ID)
                .map(AuthRuleEntity::getRegistrationEnabled)
                .orElse(DEFAULT_REGISTRATION_ENABLED);
    }

    private static RuleScope parseScope(String rawScope) {
        if (rawScope == null || rawScope.isBlank()) {
            throw new IllegalArgumentException("scope must not be blank");
        }
        try {
            return RuleScope.valueOf(rawScope.trim().toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException("Unsupported rule scope: " + rawScope);
        }
    }

    private static String normalizeAndValidateScopeId(RuleScope scope, String rawScopeId) {
        if (rawScopeId == null || rawScopeId.isBlank()) {
            throw new IllegalArgumentException("scopeId must not be blank");
        }
        String trimmed = rawScopeId.trim();
        if (scope == RuleScope.GLOBAL) {
            if (!AuthRuleSource.GLOBAL_SCOPE_ID.equalsIgnoreCase(trimmed)) {
                throw new IllegalArgumentException("GLOBAL scope must use scopeId 'GLOBAL'");
            }
            return AuthRuleSource.GLOBAL_SCOPE_ID;
        }
        return trimmed;
    }

    private static void validateRuleValues(RuleScope scope, UpdateAuthRulesRequest request) {
        if (scope == RuleScope.GLOBAL) {
            if (request.minAge() == null || request.maxAge() == null || request.registrationEnabled() == null) {
                throw new IllegalArgumentException(
                        "GLOBAL rule updates must specify minAge, maxAge, and registrationEnabled"
                );
            }
        } else if (request.minAge() == null && request.maxAge() == null && request.registrationEnabled() == null) {
            throw new IllegalArgumentException(
                    "Override update must specify at least one of minAge, maxAge, or registrationEnabled"
            );
        }
        if (request.minAge() != null && request.minAge() < 1) {
            throw new IllegalArgumentException("minAge must be positive");
        }
        if (request.maxAge() != null && request.maxAge() < 1) {
            throw new IllegalArgumentException("maxAge must be positive");
        }
        if (request.minAge() != null && request.maxAge() != null && request.minAge() > request.maxAge()) {
            throw new IllegalArgumentException(
                    "minAge (" + request.minAge() + ") must be <= maxAge (" + request.maxAge() + ")"
            );
        }
    }

    private String serializeRuleState(AuthRuleEntity entity) {
        Map<String, Object> state = new LinkedHashMap<>();
        state.put("scope", entity.getScope().name());
        state.put("scopeId", entity.getScopeId());
        state.put("minAge", entity.getMinAge());
        state.put("maxAge", entity.getMaxAge());
        state.put("registrationEnabled", entity.getRegistrationEnabled());
        return objectMapper.writeValueAsString(state);
    }

    private static String normalizeOptional(String value) {
        return (value == null || value.isBlank()) ? null : value.trim();
    }
}
