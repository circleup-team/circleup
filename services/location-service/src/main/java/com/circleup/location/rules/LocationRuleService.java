package com.circleup.location.rules;

import static com.circleup.common.rules.RuleScope.*;

import com.circleup.common.rules.RuleContext;
import com.circleup.common.rules.RuleScope;
import java.time.Clock;
import java.time.Instant;
import java.util.EnumMap;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.ObjectMapper;

@Service
public class LocationRuleService {
    private final LocationRuleRepository rules;
    private final LocationAuditLogRepository audits;
    private final LocationRuleCache cache;
    private final ObjectMapper json;
    private final Clock clock;
    private final TransactionTemplate transaction;
    private final org.springframework.context.ApplicationEventPublisher events;

    public record EnablementChanged(RuleScope scope, String id) {
        public boolean appliesTo(String org, String region) {
            RuleContext context = RuleContext.of(org, region);
            return scope == GLOBAL || (scope == ORG && id.equals(context.orgId()))
                    || (scope == REGION && id.equals(context.regionCode()));
        }
    }

    // Acquire the rule seed before any share lock. Writers hold it through commit.
    public void lockPolicy() { requireSeed(rules.findSharedByScope(GLOBAL)); }

    public void lockForCleanup() { requireSeed(rules.findExclusiveByScope(GLOBAL)); }

    public LocationRuleService(LocationRuleRepository rules, LocationAuditLogRepository audits,
                               LocationRuleCache cache, ObjectMapper json, Clock clock,
                               PlatformTransactionManager transactions,
                               org.springframework.context.ApplicationEventPublisher events) {
        this.events = events;
        this.rules = rules;
        this.audits = audits;
        this.cache = cache;
        this.json = json;
        this.clock = clock;
        this.transaction = new TransactionTemplate(transactions);
    }

    @Transactional(readOnly = true)
    public List<LocationRuleDto> listRules() {
        return rules.findAllByOrderByScopeAscScopeIdAsc().stream().map(LocationRuleEntity::dto).toList();
    }

    @Transactional
    public LocationRuleDto update(UUID actor, String rawScope, String id, LocationRuleValues values) {
        Objects.requireNonNull(actor);
        RuleScope scope;
        try {
            scope = RuleScope.valueOf(rawScope.toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException | NullPointerException ex) {
            throw new IllegalArgumentException("Expected GLOBAL, REGION or ORG", ex);
        }
        if (scope == GLOBAL && "GLOBAL".equalsIgnoreCase(id)) {
            id = "GLOBAL";
        }
        validateId(scope, id);
        if (LocationRuleValues.EMPTY.equals(values)) {
            throw new IllegalArgumentException("Specify at least one rule override");
        }
        values.validate(scope == GLOBAL);

        LocationRuleEntity global = requireSeed(rules.findExclusiveByScope(GLOBAL));
        LocationRuleEntity row = scope == GLOBAL ? global : rules.findByScopeAndScopeId(scope, id).orElse(null);
        Boolean previous = row == null ? null : row.values().locationEnabled();
        String before = row == null ? null : json.writeValueAsString(row.values());
        if (row == null) {
            row = new LocationRuleEntity(scope, id);
        }
        row.replace(values, actor, Instant.now(clock));
        LocationRuleDto result = rules.saveAndFlush(row).dto();
        audits.saveAndFlush(new LocationAuditLogEntity(result, before, json.writeValueAsString(values)));

        // Delete while the exclusive lock is held. A missed read cannot refill until commit
        // or rollback. A Redis failure aborts the transaction. Never publish a pending value.
        if (!Objects.equals(previous, values.locationEnabled()) && !Boolean.TRUE.equals(values.locationEnabled())) {
            events.publishEvent(new EnablementChanged(scope, id));
        }
        cache.invalidate(scope, id);
        return result;
    }

    public LocationRuleValues effective(String orgId, String region) {
        RuleContext context = RuleContext.of(orgId, region);
        // Position writes already hold a share lock. Read all scopes from one database
        // snapshot, including uncommitted changes, without publishing any of them to Redis.
        if (TransactionSynchronizationManager.isActualTransactionActive()) {
            if (context.hasOrg()) validateId(ORG, context.orgId());
            if (context.hasRegion()) validateId(REGION, context.regionCode());
            var rows = new EnumMap<RuleScope, LocationRuleEntity>(RuleScope.class);
            for (var row : rules.findApplicable(context.regionCode(), context.orgId())) {
                rows.put(row.scope(), row);
            }
            var global = requireSeed(rows.get(GLOBAL)).values();
            var regional = rows.containsKey(REGION) ? rows.get(REGION).values() : LocationRuleValues.EMPTY;
            var org = rows.containsKey(ORG) ? rows.get(ORG).values() : LocationRuleValues.EMPTY;
            return org.inherit(regional).inherit(global);
        }
        LocationRuleValues org = context.hasOrg() ? load(ORG, context.orgId()) : LocationRuleValues.EMPTY;
        LocationRuleValues regional = context.hasRegion() ? load(REGION, context.regionCode()) : LocationRuleValues.EMPTY;
        return org.inherit(regional).inherit(load(GLOBAL, "GLOBAL"));
    }

    private LocationRuleValues load(RuleScope scope, String id) {
        validateId(scope, id);
        return cache.get(scope, id).orElseGet(() -> transaction.execute(status -> {
            LocationRuleEntity seed = requireSeed(rules.findSharedByScope(GLOBAL));
            LocationRuleValues values = scope == GLOBAL ? seed.values() : read(scope, id);
            values.validate(scope == GLOBAL);
            cache.put(scope, id, values);
            return values;
        }));
    }

    private LocationRuleValues read(RuleScope scope, String id) {
        return rules.findByScopeAndScopeId(scope, id).map(LocationRuleEntity::values)
                .orElseGet(() -> {
                    if (scope == GLOBAL) {
                        throw new IllegalStateException("Missing GLOBAL location rules");
                    }
                    return LocationRuleValues.EMPTY;
                });
    }

    private static LocationRuleEntity requireSeed(LocationRuleEntity seed) {
        if (seed == null) {
            throw new IllegalStateException("Missing GLOBAL location rules");
        }
        return seed;
    }

    private static void validateId(RuleScope scope, String id) {
        if (id == null || !id.matches("[A-Za-z0-9][A-Za-z0-9._-]{0,127}")
                || (scope == GLOBAL ? !"GLOBAL".equals(id) : "GLOBAL".equalsIgnoreCase(id))) {
            throw new IllegalArgumentException("Invalid scope ID for " + scope);
        }
    }

    public LocationRuleValues requireEnabled(String orgId, String region) {
        LocationRuleValues values = effective(orgId, region);
        if (!values.locationEnabled()) {
            throw new LocationRuleViolation("FEATURE_DISABLED", "Location is disabled");
        }
        return values;
    }

    public void validateDuration(String orgId, String region, int minutes) {
        LocationRuleValues values = requireEnabled(orgId, region);
        if (minutes < 1 || minutes > values.maxLiveShareDurationMinutes()) {
            throw new LocationRuleViolation("INVALID_SHARE_DURATION", "Duration must be between 1 and "
                    + values.maxLiveShareDurationMinutes() + " minutes");
        }
    }
}
