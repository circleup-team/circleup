package com.circleup.chat.rules;

import com.circleup.chat.audit.AuditLogEntity;
import com.circleup.chat.audit.AuditLogRepository;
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
 * Reads and updates the chat rules R-CHAT-1 to R-CHAT-3.
 */
@Service
public class ChatRuleService {

    public static final String ACTION_RULES_UPDATED = "CHAT_RULES_UPDATED";

    static final String GLOBAL_SCOPE_ID = "GLOBAL";
    /** Same values as the GLOBAL row seeded by V1+V7. Used only if that row is missing. */
    static final ChatRuleValues DEFAULTS = new ChatRuleValues(true, 2000, 30, true);

    private static final int MAX_SCOPE_ID_LENGTH = 128;

    private final ChatRuleRepository ruleRepository;
    private final AuditLogRepository auditLogRepository;
    private final ChatRuleCache cache;
    private final JsonMapper jsonMapper;

    public ChatRuleService(
            ChatRuleRepository ruleRepository,
            AuditLogRepository auditLogRepository,
            ChatRuleCache cache,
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
    public EffectiveChatRules getEffectiveRules(String orgId, String region) {
        RuleContext context = RuleContext.of(orgId, region);
        ChatRuleValues values = ChatRuleValues.NONE;
        if (context.hasOrg()) {
            values = values.orElse(load(RuleScope.ORG, context.orgId()));
        }
        if (context.hasRegion()) {
            values = values.orElse(load(RuleScope.REGION, context.regionCode()));
        }
        values = values.orElse(load(RuleScope.GLOBAL, GLOBAL_SCOPE_ID)).orElse(DEFAULTS);
        return new EffectiveChatRules(
                values.chatEnabled(),
                values.maxMessageLength(),
                values.maxMessagesPerMinute(),
                Boolean.TRUE.equals(values.directMessagesEnabled())
        );
    }

    /** Lists the rules of every scope that has a row. */
    public ChatRulesListResponse listRules() {
        List<ChatRuleDto> items = ruleRepository.findAllByOrderByScopeAscScopeIdAsc().stream()
                .map(ChatRuleDto::from)
                .toList();
        return new ChatRulesListResponse(items, items.size());
    }

    /**
     * Replaces the rules of one scope and records the change in the audit log. The next call to
     * {@link #getEffectiveRules} sees the new values.
     *
     * @throws IllegalArgumentException if the scope, the scope ID or the set of rules is not valid
     */
    @Transactional
    public ChatRuleDto updateRules(UUID actorId, String rawScope, String rawScopeId, UpdateChatRulesRequest request) {
        RuleScope scope = parseScope(rawScope);
        String scopeId = parseScopeId(scope, rawScopeId);
        ChatRuleValues newValues = request.toValues();
        requireEnoughRules(scope, newValues);

        Optional<ChatRuleEntity> existing = ruleRepository.findForUpdate(scope, scopeId);
        if (scope == RuleScope.GLOBAL && newValues.directMessagesEnabled() == null) {
            Boolean fallbackDirect = existing
                    .map(entity -> entity.getValues().directMessagesEnabled())
                    .orElse(Boolean.TRUE);
            newValues = new ChatRuleValues(
                    newValues.chatEnabled(),
                    newValues.maxMessageLength(),
                    newValues.maxMessagesPerMinute(),
                    fallbackDirect
            );
        }
        ChatRuleValues committedValues = newValues;
        String oldJson = existing.map(ChatRuleEntity::getValues).map(jsonMapper::writeValueAsString).orElse(null);

        Instant now = Instant.now();
        ChatRuleEntity rule = existing.orElseGet(() -> new ChatRuleEntity(scope, scopeId));
        rule.update(committedValues, actorId, now);
        ruleRepository.save(rule);
        auditLogRepository.save(new AuditLogEntity(
                actorId,
                ACTION_RULES_UPDATED,
                scope.name(),
                scopeId,
                oldJson,
                jsonMapper.writeValueAsString(committedValues),
                now
        ));

        // Only after the commit: a rolled back update must not reach the cache.
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                cache.replace(scope, scopeId, committedValues);
            }
        });
        return ChatRuleDto.from(rule);
    }

    private ChatRuleValues load(RuleScope scope, String scopeId) {
        return cache.get(scope, scopeId).orElseGet(() -> {
            ChatRuleValues values = ruleRepository.findByScopeAndScopeId(scope, scopeId)
                    .map(ChatRuleEntity::getValues)
                    .orElse(ChatRuleValues.NONE);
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

    private static void requireEnoughRules(RuleScope scope, ChatRuleValues values) {
        if (scope == RuleScope.GLOBAL) {
            if (values.chatEnabled() == null || values.maxMessageLength() == null
                    || values.maxMessagesPerMinute() == null) {
                throw new IllegalArgumentException("GLOBAL rules must set every chat rule");
            }
        } else if (values.equals(ChatRuleValues.NONE)) {
            throw new IllegalArgumentException("Set at least one chat rule");
        }
    }
}
