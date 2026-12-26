package com.circleup.call.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.circleup.call.entity.AuditLogEntity;
import com.circleup.call.grpc.client.GroupServiceClient;
import com.circleup.call.repository.AuditLogRepository;
import com.circleup.call.rules.CallRuleCache;
import com.circleup.call.rules.CallRuleDto;
import com.circleup.call.rules.CallRuleService;
import com.circleup.call.rules.CallRuleValues;
import com.circleup.call.rules.EffectiveCallRules;
import com.circleup.call.rules.UpdateCallRulesRequest;
import com.circleup.common.rules.RuleScope;
import java.util.List;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.json.JsonMapper;

/**
 * Runs the V1 migration and the rules package against real PostgreSQL and Redis. That the context
 * starts also shows that the JPA entities match the migrated tables ({@code ddl-auto: validate}).
 */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.NONE,
        properties = {
                "circleup.call.group-service.enabled=false",
                "circleup.grpc.enabled=false",
                "circleup.call.auto-end.enabled=false"})
@Testcontainers(disabledWithoutDocker = true)
class CallRulesIntegrationTest {

    /** Not used here; replaces the mTLS client, which needs certificates. */
    @MockitoBean
    private GroupServiceClient groupServiceClient;

    private static final EffectiveCallRules DEFAULTS = new EffectiveCallRules(true, 8, 60, true);
    private static final UUID ADMIN = UUID.randomUUID();

    @Container
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:16-alpine");

    @Container
    static final GenericContainer<?> REDIS = new GenericContainer<>("redis:7-alpine").withExposedPorts(6379);

    @DynamicPropertySource
    static void containerProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.data.redis.host", REDIS::getHost);
        registry.add("spring.data.redis.port", () -> REDIS.getMappedPort(6379));
    }

    @Autowired
    private CallRuleService ruleService;
    @Autowired
    private CallRuleCache cache;
    @Autowired
    private AuditLogRepository auditLogRepository;
    @Autowired
    private Flyway flyway;
    @Autowired
    private JdbcTemplate jdbc;
    @Autowired
    private StringRedisTemplate redis;
    @Autowired
    private TransactionTemplate transaction;
    @Autowired
    private JsonMapper jsonMapper;

    /** Back to a freshly migrated database and an empty cache. */
    @BeforeEach
    void reset() {
        jdbc.update("DELETE FROM calls");
        jdbc.update("DELETE FROM audit_log");
        jdbc.update("DELETE FROM rules WHERE scope <> 'GLOBAL'");
        jdbc.update("UPDATE rules SET calls_enabled = TRUE, max_participants = 8, max_duration_minutes = 60, "
                + "video_allowed = TRUE, direct_calls_enabled = TRUE, updated_by = NULL");
        redis.execute((RedisCallback<Void>) connection -> {
            connection.serverCommands().flushDb();
            return null;
        });
    }

    @Test
    void migrationSeedsTheGlobalDefaults() {
        assertThat(flyway.migrate().migrationsExecuted).isZero();

        List<CallRuleDto> rules = ruleService.listRules().items();
        assertThat(rules).hasSize(1);
        assertThat(rules.getFirst().scope()).isEqualTo(RuleScope.GLOBAL);
        assertThat(ruleService.getEffectiveRules(null, "IN-KL")).isEqualTo(DEFAULTS);
    }

    @Test
    void orgWinsOverRegionAndRegionOverGlobalForEachRule() {
        update("REGION", "IN-KL", new UpdateCallRulesRequest(null, 5, null, false));
        update("ORG", "org-1", new UpdateCallRulesRequest(null, 12, null, null));

        assertThat(ruleService.getEffectiveRules("org-1", "IN-KL"))
                .isEqualTo(new EffectiveCallRules(true, 12, 60, false));
        assertThat(ruleService.getEffectiveRules(null, "IN-KL"))
                .isEqualTo(new EffectiveCallRules(true, 5, 60, false));
        assertThat(ruleService.getEffectiveRules("org-1", "US-CA"))
                .isEqualTo(new EffectiveCallRules(true, 12, 60, true));
        assertThat(ruleService.getEffectiveRules("org-2", "US-CA")).isEqualTo(DEFAULTS);
    }

    @Test
    void anUpdateAtAnyScopeAppliesToTheVeryNextRead() {
        assertThat(ruleService.getEffectiveRules("org-1", "IN-KL")).isEqualTo(DEFAULTS);

        update("GLOBAL", "global", new UpdateCallRulesRequest(false, 6, 45, true));
        assertThat(ruleService.getEffectiveRules("org-1", "IN-KL"))
                .isEqualTo(new EffectiveCallRules(false, 6, 45, true));

        update("REGION", "IN-KL", new UpdateCallRulesRequest(true, null, null, null));
        assertThat(ruleService.getEffectiveRules("org-1", "IN-KL"))
                .isEqualTo(new EffectiveCallRules(true, 6, 45, true));

        update("ORG", "org-1", new UpdateCallRulesRequest(null, null, 90, null));
        assertThat(ruleService.getEffectiveRules("org-1", "IN-KL"))
                .isEqualTo(new EffectiveCallRules(true, 6, 90, true));

        // An update replaces the row: max duration is no longer set by the organisation.
        update("ORG", "org-1", new UpdateCallRulesRequest(null, 20, null, null));
        assertThat(ruleService.getEffectiveRules("org-1", "IN-KL"))
                .isEqualTo(new EffectiveCallRules(true, 20, 45, true));
    }

    @Test
    void servesRepeatedReadsFromRedisWithAnExpiry() {
        ruleService.getEffectiveRules("org-1", "IN-KL");
        jdbc.update("UPDATE rules SET max_participants = 3");

        assertThat(ruleService.getEffectiveRules("org-1", "IN-KL")).isEqualTo(DEFAULTS);
        assertThat(redis.keys("*")).containsExactlyInAnyOrder(
                "call:rules:GLOBAL:GLOBAL", "call:rules:REGION:IN-KL", "call:rules:ORG:org-1");
        assertThat(redis.getExpire("call:rules:GLOBAL:GLOBAL")).isBetween(1L, 900L);
    }

    @Test
    void aReadThatStartedBeforeAnUpdateCannotCacheTheOldValues() {
        update("GLOBAL", "GLOBAL", new UpdateCallRulesRequest(false, 8, 60, true));

        // What a reader does that loaded the row just before the update committed.
        cache.putIfAbsent(RuleScope.GLOBAL, "GLOBAL", new CallRuleValues(true, 8, 60, true));

        assertThat(ruleService.getEffectiveRules(null, null).callsEnabled()).isFalse();
    }

    @Test
    void recoversFromAnUnreadableCacheEntry() {
        redis.opsForValue().set("call:rules:GLOBAL:GLOBAL", "{broken");

        assertThat(ruleService.getEffectiveRules(null, null)).isEqualTo(DEFAULTS);
        assertThat(cache.get(RuleScope.GLOBAL, "GLOBAL")).contains(new CallRuleValues(true, 8, 60, true, true));
    }

    @Test
    void recordsEveryUpdateInTheAuditLog() {
        update("REGION", "IN-KL", new UpdateCallRulesRequest(null, 5, null, null));
        update("REGION", "IN-KL", new UpdateCallRulesRequest(null, 6, null, null));

        List<AuditLogEntity> log =
                auditLogRepository.findByTargetScopeAndTargetScopeIdOrderByCreatedAtDesc("REGION", "IN-KL");
        assertThat(log).hasSize(2).allSatisfy(entry -> {
            assertThat(entry.getActorId()).isEqualTo(ADMIN);
            assertThat(entry.getAction()).isEqualTo(CallRuleService.ACTION_RULES_UPDATED);
            assertThat(entry.getCreatedAt()).isNotNull();
        });
        assertThat(log.get(1).getOldValue()).isNull();
        assertThat(read(log.get(1).getNewValue())).isEqualTo(new CallRuleValues(null, 5, null, null));
        assertThat(read(log.get(0).getOldValue())).isEqualTo(new CallRuleValues(null, 5, null, null));
        assertThat(read(log.get(0).getNewValue())).isEqualTo(new CallRuleValues(null, 6, null, null));
    }

    @Test
    void aRolledBackUpdateLeavesNoTrace() {
        transaction.executeWithoutResult(status -> {
            update("GLOBAL", "GLOBAL", new UpdateCallRulesRequest(false, 2, 1, false));
            status.setRollbackOnly();
        });

        assertThat(redis.keys("*")).isEmpty();
        assertThat(ruleService.getEffectiveRules(null, null)).isEqualTo(DEFAULTS);
        assertThat(auditLogRepository.count()).isZero();
    }

    @Test
    void databaseRefusesRulesThatCouldNotWork() {
        assertThatThrownBy(() -> jdbc.update("UPDATE rules SET video_allowed = NULL WHERE scope = 'GLOBAL'"))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update("UPDATE rules SET max_participants = 1"))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update("INSERT INTO rules (scope, scope_id) VALUES ('GLOBAL', 'other')"))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void databaseAllowsOneOpenCallPerGroup() {
        UUID group = UUID.randomUUID();
        UUID first = insertCall(group);

        assertThatThrownBy(() -> insertCall(group)).isInstanceOf(DuplicateKeyException.class);
        insertCall(UUID.randomUUID());

        assertThatThrownBy(() -> jdbc.update("UPDATE calls SET status = 'ENDED' WHERE id = ?", first))
                .as("an ended call needs an end time")
                .isInstanceOf(DataIntegrityViolationException.class);
        jdbc.update("UPDATE calls SET status = 'ENDED', ended_at = NOW() WHERE id = ?", first);
        insertCall(group);
    }

    @Test
    void databaseAllowsRejoiningACallButNotJoiningItTwice() {
        UUID call = insertCall(UUID.randomUUID());
        UUID user = UUID.randomUUID();
        String join = "INSERT INTO call_participants (call_id, user_id) VALUES (?, ?)";
        jdbc.update(join, call, user);

        assertThatThrownBy(() -> jdbc.update(join, call, user)).isInstanceOf(DuplicateKeyException.class);

        jdbc.update("UPDATE call_participants SET left_at = NOW() WHERE call_id = ? AND user_id = ?", call, user);
        jdbc.update(join, call, user);
    }

    private void update(String scope, String scopeId, UpdateCallRulesRequest request) {
        ruleService.updateRules(ADMIN, scope, scopeId, request);
    }

    private CallRuleValues read(String json) {
        return jsonMapper.readValue(json, CallRuleValues.class);
    }

    private UUID insertCall(UUID groupId) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO calls (id, group_id, room_name, type, started_by, region) "
                + "VALUES (?, ?, ?, 'VIDEO', ?, 'IN-KL')", id, groupId, "call-" + id, UUID.randomUUID());
        return id;
    }
}
