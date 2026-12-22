package com.circleup.events.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.circleup.common.rules.RuleScope;
import com.circleup.events.entity.AuditLogEntity;
import com.circleup.events.grpc.client.CallServiceClient;
import com.circleup.events.grpc.client.GroupServiceClient;
import com.circleup.events.repository.AuditLogRepository;
import com.circleup.events.rules.EffectiveEventRules;
import com.circleup.events.rules.EventRuleCache;
import com.circleup.events.rules.EventRuleDto;
import com.circleup.events.rules.EventRuleService;
import com.circleup.events.rules.EventRuleValues;
import com.circleup.events.rules.UpdateEventRulesRequest;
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
                "circleup.events.group-service.enabled=false",
                "circleup.events.call-service.enabled=false",
                "circleup.events.reminders.enabled=false",
                "circleup.grpc.enabled=false"
        })
@Testcontainers(disabledWithoutDocker = true)
class EventRulesIntegrationTest {

    private static final EffectiveEventRules DEFAULTS = new EffectiveEventRules(true, 20, 3);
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

    /** No certificates here; events themselves are covered by EventsIntegrationTest. */
    @MockitoBean
    private GroupServiceClient groupServiceClient;
    @MockitoBean
    private CallServiceClient callServiceClient;

    @Autowired
    private EventRuleService ruleService;
    @Autowired
    private EventRuleCache cache;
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
        jdbc.update("DELETE FROM events");
        jdbc.update("DELETE FROM audit_log");
        jdbc.update("DELETE FROM rules WHERE scope <> 'GLOBAL'");
        jdbc.update("UPDATE rules SET events_enabled = TRUE, max_upcoming_events_per_group = 20, "
                + "max_reminders_per_event = 3, updated_by = NULL");
        redis.execute((RedisCallback<Void>) connection -> {
            connection.serverCommands().flushDb();
            return null;
        });
    }

    @Test
    void migrationSeedsTheGlobalDefaults() {
        assertThat(flyway.migrate().migrationsExecuted).isZero();

        List<EventRuleDto> rules = ruleService.listRules().items();
        assertThat(rules).hasSize(1);
        assertThat(rules.getFirst().scope()).isEqualTo(RuleScope.GLOBAL);
        assertThat(ruleService.getEffectiveRules(null, "IN-KL")).isEqualTo(DEFAULTS);
    }

    @Test
    void orgWinsOverRegionAndRegionOverGlobalForEachRule() {
        update("REGION", "IN-KL", new UpdateEventRulesRequest(null, 10, 1));
        update("ORG", "org-1", new UpdateEventRulesRequest(null, 50, null));

        assertThat(ruleService.getEffectiveRules("org-1", "IN-KL"))
                .isEqualTo(new EffectiveEventRules(true, 50, 1));
        assertThat(ruleService.getEffectiveRules(null, "IN-KL"))
                .isEqualTo(new EffectiveEventRules(true, 10, 1));
        assertThat(ruleService.getEffectiveRules("org-1", "US-CA"))
                .isEqualTo(new EffectiveEventRules(true, 50, 3));
        assertThat(ruleService.getEffectiveRules("org-2", "US-CA")).isEqualTo(DEFAULTS);
    }

    @Test
    void anUpdateAtAnyScopeAppliesToTheVeryNextRead() {
        assertThat(ruleService.getEffectiveRules("org-1", "IN-KL")).isEqualTo(DEFAULTS);

        update("GLOBAL", "global", new UpdateEventRulesRequest(false, 5, 2));
        assertThat(ruleService.getEffectiveRules("org-1", "IN-KL"))
                .isEqualTo(new EffectiveEventRules(false, 5, 2));

        update("REGION", "IN-KL", new UpdateEventRulesRequest(true, null, null));
        assertThat(ruleService.getEffectiveRules("org-1", "IN-KL"))
                .isEqualTo(new EffectiveEventRules(true, 5, 2));

        update("ORG", "org-1", new UpdateEventRulesRequest(null, null, 0));
        assertThat(ruleService.getEffectiveRules("org-1", "IN-KL"))
                .isEqualTo(new EffectiveEventRules(true, 5, 0));

        // An update replaces the row: max reminders is no longer set by the organisation.
        update("ORG", "org-1", new UpdateEventRulesRequest(null, 30, null));
        assertThat(ruleService.getEffectiveRules("org-1", "IN-KL"))
                .isEqualTo(new EffectiveEventRules(true, 30, 2));
    }

    @Test
    void servesRepeatedReadsFromRedisWithAnExpiry() {
        ruleService.getEffectiveRules("org-1", "IN-KL");
        jdbc.update("UPDATE rules SET max_upcoming_events_per_group = 3");

        assertThat(ruleService.getEffectiveRules("org-1", "IN-KL")).isEqualTo(DEFAULTS);
        assertThat(redis.keys("*")).containsExactlyInAnyOrder(
                "circleup:events:rules:GLOBAL:GLOBAL",
                "circleup:events:rules:REGION:IN-KL",
                "circleup:events:rules:ORG:org-1");
        assertThat(redis.getExpire("circleup:events:rules:GLOBAL:GLOBAL")).isBetween(1L, 900L);
    }

    @Test
    void scopeIdsWithSeparatorsGetTheirOwnKey() {
        update("ORG", "acme:REGION:IN-KL", new UpdateEventRulesRequest(false, null, null));

        assertThat(ruleService.getEffectiveRules("acme:REGION:IN-KL", null).eventsEnabled()).isFalse();
        assertThat(ruleService.getEffectiveRules("acme", "IN-KL").eventsEnabled()).isTrue();
        assertThat(redis.keys("*")).contains("circleup:events:rules:ORG:acme%3AREGION%3AIN-KL");
    }

    @Test
    void aReadThatStartedBeforeAnUpdateCannotCacheTheOldValues() {
        update("GLOBAL", "GLOBAL", new UpdateEventRulesRequest(false, 20, 3));

        // What a reader does that loaded the row just before the update committed.
        cache.putIfAbsent(RuleScope.GLOBAL, "GLOBAL", new EventRuleValues(true, 20, 3));

        assertThat(ruleService.getEffectiveRules(null, null).eventsEnabled()).isFalse();
    }

    @Test
    void recoversFromAnUnreadableCacheEntry() {
        redis.opsForValue().set("circleup:events:rules:GLOBAL:GLOBAL", "{broken");

        assertThat(ruleService.getEffectiveRules(null, null)).isEqualTo(DEFAULTS);
        assertThat(cache.get(RuleScope.GLOBAL, "GLOBAL")).contains(new EventRuleValues(true, 20, 3));
    }

    @Test
    void recordsEveryUpdateInTheAuditLog() {
        update("REGION", "IN-KL", new UpdateEventRulesRequest(null, 10, null));
        update("REGION", "IN-KL", new UpdateEventRulesRequest(null, 12, null));

        List<AuditLogEntity> log =
                auditLogRepository.findByTargetScopeAndTargetScopeIdOrderByCreatedAtDesc("REGION", "IN-KL");
        assertThat(log).hasSize(2).allSatisfy(entry -> {
            assertThat(entry.getActorId()).isEqualTo(ADMIN);
            assertThat(entry.getAction()).isEqualTo(EventRuleService.ACTION_RULES_UPDATED);
            assertThat(entry.getCreatedAt()).isNotNull();
        });
        assertThat(log.get(1).getOldValue()).isNull();
        assertThat(read(log.get(1).getNewValue())).isEqualTo(new EventRuleValues(null, 10, null));
        assertThat(read(log.get(0).getOldValue())).isEqualTo(new EventRuleValues(null, 10, null));
        assertThat(read(log.get(0).getNewValue())).isEqualTo(new EventRuleValues(null, 12, null));
    }

    @Test
    void aRolledBackUpdateLeavesNoTrace() {
        transaction.executeWithoutResult(status -> {
            update("GLOBAL", "GLOBAL", new UpdateEventRulesRequest(false, 1, 0));
            status.setRollbackOnly();
        });

        assertThat(redis.keys("*")).isEmpty();
        assertThat(ruleService.getEffectiveRules(null, null)).isEqualTo(DEFAULTS);
        assertThat(auditLogRepository.count()).isZero();
    }

    @Test
    void databaseRefusesRulesThatCouldNotWork() {
        assertThatThrownBy(() -> jdbc.update("UPDATE rules SET events_enabled = NULL WHERE scope = 'GLOBAL'"))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update("UPDATE rules SET max_upcoming_events_per_group = 0"))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update("UPDATE rules SET max_reminders_per_event = -1"))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update("INSERT INTO rules (scope, scope_id) VALUES ('GLOBAL', 'other')"))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void databaseKeepsEventsConsistent() {
        assertThatThrownBy(() -> jdbc.update("INSERT INTO events (group_id, title, starts_at, ends_at, created_by) "
                        + "VALUES (?, 'Picnic', NOW() + INTERVAL '1 day', NOW(), ?)", UUID.randomUUID(), UUID.randomUUID()))
                .as("an event cannot end before it starts")
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update("INSERT INTO events (group_id, title, starts_at, created_by) "
                        + "VALUES (?, '  ', NOW(), ?)", UUID.randomUUID(), UUID.randomUUID()))
                .as("an event needs a title")
                .isInstanceOf(DataIntegrityViolationException.class);

        UUID event = insertEvent();
        assertThatThrownBy(() -> jdbc.update("UPDATE events SET status = 'CANCELLED' WHERE id = ?", event))
                .as("a cancelled event needs a cancel time")
                .isInstanceOf(DataIntegrityViolationException.class);
        jdbc.update("UPDATE events SET status = 'CANCELLED', cancelled_at = NOW() WHERE id = ?", event);
    }

    @Test
    void databaseKeepsOneRsvpPerMemberAndEvent() {
        UUID event = insertEvent();
        UUID user = UUID.randomUUID();
        String rsvp = "INSERT INTO event_rsvps (event_id, user_id, response) VALUES (?, ?, ?)";
        jdbc.update(rsvp, event, user, "GOING");

        assertThatThrownBy(() -> jdbc.update(rsvp, event, user, "MAYBE")).isInstanceOf(DuplicateKeyException.class);
        assertThatThrownBy(() -> jdbc.update(rsvp, event, UUID.randomUUID(), "YES"))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void databaseKeepsRemindersDistinctAndWithinThirtyDays() {
        UUID event = insertEvent();
        String reminder = "INSERT INTO event_reminders (event_id, offset_minutes, remind_at) VALUES (?, ?, NOW())";
        jdbc.update(reminder, event, 0);
        jdbc.update(reminder, event, 43200);

        assertThatThrownBy(() -> jdbc.update(reminder, event, 0)).isInstanceOf(DuplicateKeyException.class);
        assertThatThrownBy(() -> jdbc.update(reminder, event, -5))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update(reminder, event, 43201))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void deletingAnEventDeletesItsRsvpsAndReminders() {
        UUID event = insertEvent();
        jdbc.update("INSERT INTO event_rsvps (event_id, user_id, response) VALUES (?, ?, 'GOING')",
                event, UUID.randomUUID());
        jdbc.update("INSERT INTO event_reminders (event_id, offset_minutes, remind_at) VALUES (?, 60, NOW())", event);

        jdbc.update("DELETE FROM events WHERE id = ?", event);

        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM event_rsvps", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM event_reminders", Integer.class)).isZero();
    }

    private void update(String scope, String scopeId, UpdateEventRulesRequest request) {
        ruleService.updateRules(ADMIN, scope, scopeId, request);
    }

    private EventRuleValues read(String json) {
        return jsonMapper.readValue(json, EventRuleValues.class);
    }

    private UUID insertEvent() {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO events (id, group_id, title, starts_at, created_by) "
                + "VALUES (?, ?, 'Picnic', NOW() + INTERVAL '1 day', ?)", id, UUID.randomUUID(), UUID.randomUUID());
        return id;
    }
}
