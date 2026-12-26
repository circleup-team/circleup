package com.circleup.call.rules;

import com.circleup.call.entity.AuditLogEntity;
import com.circleup.call.repository.AuditLogRepository;
import com.circleup.common.rules.RuleContext;
import com.circleup.common.rules.RuleScope;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import tools.jackson.databind.json.JsonMapper;

/**
 * Reads and updates the call rules R-CALL-1 to R-CALL-4.
 */
@Service
public class CallRuleService {

    public static final String ACTION_RULES_UPDATED = "CALL_RULES_UPDATED";

    static final String GLOBAL_SCOPE_ID = "GLOBAL";
    /** Same values as the GLOBAL row seeded by V1+V5 migrations. Used only if that row is missing. */
    static final CallRuleValues DEFAULTS = new CallRuleValues(true, 8, 60, true, true);

    private static final int MAX_SCOPE_ID_LENGTH = 128;

    private final CallRuleRepository ruleRepository;
    private final AuditLogRepository auditLogRepository;
    private final CallRuleCache cache;
    private final JsonMapper jsonMapper;

    public CallRuleService(
            CallRuleRepository ruleRepository,
            AuditLogRepository auditLogRepository,
            CallRuleCache cache,
            JsonMapper jsonMapper
    ) {
        this.ruleRepository = ruleRepository;
        this.auditLogRepository = auditLogRepository;
        this.cache = cache;
        this.jsonMapper = jsonMapper;
    }

    /**
     * Returns the rules that apply to a user. Each rule comes from the organisation if it sets it,
     * else from the region, else from GLOBAL.
     *
     * @param orgId  the user's organisation; null or blank if they have none
     * @param region the user's region; null or blank for the global rules
     */
    public EffectiveCallRules getEffectiveRules(String orgId, String region) {
        RuleContext context = RuleContext.of(orgId, region);
        CallRuleValues values = CallRuleValues.NONE;
        if (context.hasOrg()) {
            values = values.orElse(load(RuleScope.ORG, context.orgId()));
        }
        if (context.hasRegion()) {
            values = values.orElse(load(RuleScope.REGION, context.regionCode()));
        }
        values = values.orElse(load(RuleScope.GLOBAL, GLOBAL_SCOPE_ID)).orElse(DEFAULTS);
        return new EffectiveCallRules(
                values.callsEnabled(),
                values.maxParticipants(),
                values.maxDurationMinutes(),
                values.videoAllowed(),
                Boolean.TRUE.equals(values.directCallsEnabled())
        );
    }

    /** Lists the rules of every scope that has a row. */
    public CallRulesListResponse listRules() {
        List<CallRuleDto> items = ruleRepository.findAllByOrderByScopeAscScopeIdAsc().stream()
                .map(CallRuleDto::from)
                .toList();
        return new CallRulesListResponse(items, items.size());
    }

    /**
     * Replaces the rules of one scope and records the change in the audit log. The next call to
     * {@link #getEffectiveRules} sees the new values.
     *
     * @throws IllegalArgumentException if the scope, the scope ID or the set of rules is not valid
     */
    @Transactional
    public CallRuleDto updateRules(UUID actorId, String rawScope, String rawScopeId, UpdateCallRulesRequest request) {
        RuleScope scope = parseScope(rawScope);
        String scopeId = parseScopeId(scope, rawScopeId);
        CallRuleValues newValues = request.toValues();
        requireEnoughRules(scope, newValues);

        Optional<CallRuleEntity> existing = ruleRepository.findForUpdate(scope, scopeId);
        if (scope == RuleScope.GLOBAL && newValues.directCallsEnabled() == null) {
            Boolean fallbackDirect = existing.map(entity -> entity.getValues().directCallsEnabled()).orElse(Boolean.TRUE);
            newValues = new CallRuleValues(
                    newValues.callsEnabled(),
                    newValues.maxParticipants(),
                    newValues.maxDurationMinutes(),
                    newValues.videoAllowed(),
                    fallbackDirect != null ? fallbackDirect : Boolean.TRUE
            );
        }
        String oldJson = existing.map(CallRuleEntity::getValues).map(jsonMapper::writeValueAsString).orElse(null);

        Instant now = Instant.now();
        CallRuleEntity rule = existing.orElseGet(() -> new CallRuleEntity(scope, scopeId));
        rule.update(newValues, actorId, now);
        ruleRepository.save(rule);
        CallRuleValues cachedValues = newValues;
        auditLogRepository.save(new AuditLogEntity(
                actorId,
                ACTION_RULES_UPDATED,
                scope.name(),
                scopeId,
                oldJson,
                jsonMapper.writeValueAsString(newValues),
                now
        ));

        // Only after the commit: a rolled back update must not reach the cache.
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                cache.replace(scope, scopeId, cachedValues);
            }
        });
        return CallRuleDto.from(rule);
    }

    private CallRuleValues load(RuleScope scope, String scopeId) {
        return cache.get(scope, scopeId).orElseGet(() -> {
            CallRuleValues values = ruleRepository.findByScopeAndScopeId(scope, scopeId)
                    .map(CallRuleEntity::getValues)
                    .orElse(CallRuleValues.NONE);
            cache.putIfAbsent(scope, scopeId, values);
            return values;
        });
    }

    private static RuleScope parseScope(String rawScope) {
        try {
            return RuleScope.valueOf(rawScope.trim().toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException("scope must be GLOBAL, REGION or ORG");
        }
    }

    private static String parseScopeId(RuleScope scope, String rawScopeId) {
        String scopeId = rawScopeId.trim();
        if (scope == RuleScope.GLOBAL) {
            if (!scopeId.equalsIgnoreCase(GLOBAL_SCOPE_ID)) {
                throw new IllegalArgumentException("scopeId of the GLOBAL scope must be GLOBAL");
            }
            return GLOBAL_SCOPE_ID;
        }
        if (scopeId.isEmpty() || scopeId.length() > MAX_SCOPE_ID_LENGTH) {
            throw new IllegalArgumentException("scopeId must have 1 to " + MAX_SCOPE_ID_LENGTH + " characters");
        }
        return scopeId;
    }

    private static void requireEnoughRules(RuleScope scope, CallRuleValues values) {
        if (scope == RuleScope.GLOBAL) {
            if (values.callsEnabled() == null || values.maxParticipants() == null
                    || values.maxDurationMinutes() == null || values.videoAllowed() == null) {
                throw new IllegalArgumentException("GLOBAL rules must set every call rule");
            }
        } else if (values.equals(CallRuleValues.NONE)) {
            throw new IllegalArgumentException("Set at least one call rule");
        }
    }
}
