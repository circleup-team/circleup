package com.circleup.events.rules;

import com.circleup.common.rules.RuleContext;
import com.circleup.common.rules.RuleScope;
import com.circleup.events.entity.AuditLogEntity;
import com.circleup.events.repository.AuditLogRepository;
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
 * Reads and updates the event rules R-EVT-1 to R-EVT-3.
 */
@Service
public class EventRuleService {

    public static final String ACTION_RULES_UPDATED = "EVENT_RULES_UPDATED";

    static final String GLOBAL_SCOPE_ID = "GLOBAL";
    /** Same values as the GLOBAL row seeded by V1__init.sql. Used only if that row is missing. */
    static final EventRuleValues DEFAULTS = new EventRuleValues(true, 20, 3);

    private static final int MAX_SCOPE_ID_LENGTH = 128;

    private final EventRuleRepository ruleRepository;
    private final AuditLogRepository auditLogRepository;
    private final EventRuleCache cache;
    private final JsonMapper jsonMapper;

    public EventRuleService(
            EventRuleRepository ruleRepository,
            AuditLogRepository auditLogRepository,
            EventRuleCache cache,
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
    public EffectiveEventRules getEffectiveRules(String orgId, String region) {
        RuleContext context = RuleContext.of(orgId, region);
        EventRuleValues values = EventRuleValues.NONE;
        if (context.hasOrg()) {
            values = values.orElse(load(RuleScope.ORG, context.orgId()));
        }
        if (context.hasRegion()) {
            values = values.orElse(load(RuleScope.REGION, context.regionCode()));
        }
        values = values.orElse(load(RuleScope.GLOBAL, GLOBAL_SCOPE_ID)).orElse(DEFAULTS);
        return new EffectiveEventRules(
                values.eventsEnabled(),
                values.maxUpcomingEventsPerGroup(),
                values.maxRemindersPerEvent()
        );
    }

    /** Lists the rules of every scope that has a row. */
    public EventRulesListResponse listRules() {
        List<EventRuleDto> items = ruleRepository.findAllByOrderByScopeAscScopeIdAsc().stream()
                .map(EventRuleDto::from)
                .toList();
        return new EventRulesListResponse(items, items.size());
    }

    /**
     * Replaces the rules of one scope and records the change in the audit log. The next call to
     * {@link #getEffectiveRules} sees the new values.
     *
     * @throws IllegalArgumentException if the scope, the scope ID or the set of rules is not valid
     */
    @Transactional
    public EventRuleDto updateRules(UUID actorId, String rawScope, String rawScopeId, UpdateEventRulesRequest request) {
        RuleScope scope = parseScope(rawScope);
        String scopeId = parseScopeId(scope, rawScopeId);
        EventRuleValues newValues = request.toValues();
        requireEnoughRules(scope, newValues);

        Optional<EventRuleEntity> existing = ruleRepository.findForUpdate(scope, scopeId);
        String oldJson = existing.map(EventRuleEntity::getValues).map(jsonMapper::writeValueAsString).orElse(null);

        Instant now = Instant.now();
        EventRuleEntity rule = existing.orElseGet(() -> new EventRuleEntity(scope, scopeId));
        rule.update(newValues, actorId, now);
        ruleRepository.save(rule);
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
                cache.replace(scope, scopeId, newValues);
            }
        });
        return EventRuleDto.from(rule);
    }

    private EventRuleValues load(RuleScope scope, String scopeId) {
        return cache.get(scope, scopeId).orElseGet(() -> {
            EventRuleValues values = ruleRepository.findByScopeAndScopeId(scope, scopeId)
                    .map(EventRuleEntity::getValues)
                    .orElse(EventRuleValues.NONE);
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

    private static void requireEnoughRules(RuleScope scope, EventRuleValues values) {
        if (scope == RuleScope.GLOBAL) {
            if (values.eventsEnabled() == null || values.maxUpcomingEventsPerGroup() == null
                    || values.maxRemindersPerEvent() == null) {
                throw new IllegalArgumentException("GLOBAL rules must set every event rule");
            }
        } else if (values.equals(EventRuleValues.NONE)) {
            throw new IllegalArgumentException("Set at least one event rule");
        }
    }
}
