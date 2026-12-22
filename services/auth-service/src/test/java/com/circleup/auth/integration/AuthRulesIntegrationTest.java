package com.circleup.auth.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.auth.exception.AuthRuleViolationException;
import com.circleup.auth.repository.AuthAuditLogRepository;
import com.circleup.auth.rules.AuthRuleCache;
import com.circleup.auth.rules.AuthRuleRepository;
import com.circleup.auth.rules.AuthRuleService;
import com.circleup.common.rules.RuleScope;
import com.circleup.common.security.CurrentUser;
import java.util.List;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;

@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
                "circleup.auth.jwt.allow-ephemeral-key-generation=true",
                "circleup.grpc.enabled=false"
        }
)
@ExtendWith(DockerRequiredInCiCondition.class)
@Testcontainers
class AuthRulesIntegrationTest extends com.circleup.auth.grpc.AuthHttpsFixture {

    @Container
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer(DockerImageName.parse("postgres:16-alpine"))
            .withDatabaseName("auth_db")
            .withUsername("auth_user")
            .withPassword("auth_test_pass");

    @Container
    @SuppressWarnings("resource")
    static final GenericContainer<?> REDIS = new GenericContainer<>(DockerImageName.parse("redis:7-alpine"))
            .withExposedPorts(6379)
            .waitingFor(Wait.forListeningPort());

    @DynamicPropertySource
    static void registerContainerProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.data.redis.host", REDIS::getHost);
        registry.add("spring.data.redis.port", () -> REDIS.getMappedPort(6379));
    }

    @Autowired
    private WebApplicationContext webApplicationContext;

    @Autowired
    private AuthRuleRepository authRuleRepository;

    @Autowired
    private AuthAuditLogRepository auditLogRepository;

    @Autowired
    private AuthRuleService authRuleService;

    @Autowired
    private StringRedisTemplate redisTemplate;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private Flyway flyway;

    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        mockMvc = MockMvcBuilders.webAppContextSetup(webApplicationContext)
                .apply(springSecurity())
                .build();
    }

    @Test
    void verifiesFlywaySeededSchemaIdempotencyCacheIsolationAndLiveCacheInvalidationWithoutRestart()
            throws Exception {
        // 1. Fresh V1 migration + restart idempotency (second migrate executes 0 migrations).
        assertThat(flyway.migrate().migrationsExecuted).isZero();

        Integer tableCount = jdbcTemplate.queryForObject(
                """
                SELECT COUNT(*)
                FROM information_schema.tables
                WHERE table_schema = 'public'
                  AND table_name IN ('users', 'refresh_tokens', 'rules', 'audit_log')
                """,
                Integer.class
        );
        assertThat(tableCount).isEqualTo(4);

        var allRules = authRuleRepository.findAllByOrderByScopeAscScopeIdAsc();
        assertThat(allRules).hasSize(1);
        assertThat(allRules.getFirst().getScope()).isEqualTo(RuleScope.GLOBAL);
        assertThat(allRules.getFirst().getMinAge()).isEqualTo(13);
        assertThat(allRules.getFirst().getMaxAge()).isEqualTo(100);
        assertThat(allRules.getFirst().getRegistrationEnabled()).isTrue();

        // 2. Age boundaries 12, 13, 100, 101 against seeded GLOBAL rules.
        authRuleService.validateRegistrationAge(13, null, "in-south");
        authRuleService.validateRegistrationAge(100, null, "in-south");
        assertThatThrownBy(() -> authRuleService.validateRegistrationAge(12, null, "in-south"))
                .isInstanceOf(AuthRuleViolationException.class)
                .extracting("code")
                .isEqualTo(AuthRuleService.CODE_AGE_NOT_ALLOWED);
        assertThatThrownBy(() -> authRuleService.validateRegistrationAge(101, null, "in-south"))
                .isInstanceOf(AuthRuleViolationException.class)
                .extracting("code")
                .isEqualTo(AuthRuleService.CODE_AGE_NOT_ALLOWED);

        // 3. Same org across two regions when no ORG rule exists -> distinct isolated Redis cache entries.
        var southOrgUser = new UsernamePasswordAuthenticationToken(
                new CurrentUser(UUID.randomUUID(), "USER", "in-south", "org-live"),
                null,
                List.of(new SimpleGrantedAuthority("ROLE_USER"))
        );
        var eastOrgUser = new UsernamePasswordAuthenticationToken(
                new CurrentUser(UUID.randomUUID(), "USER", "us-east", "org-live"),
                null,
                List.of(new SimpleGrantedAuthority("ROLE_USER"))
        );
        var adminAuth = new UsernamePasswordAuthenticationToken(
                new CurrentUser(UUID.randomUUID(), "ADMIN", "in-south", null),
                null,
                List.of(new SimpleGrantedAuthority("ROLE_ADMIN"))
        );

        mockMvc.perform(get("/api/v1/auth/rules/effective").with(authentication(southOrgUser)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.minAge").value(13))
                .andExpect(jsonPath("$.maxAge").value(100))
                .andExpect(jsonPath("$.registrationEnabled").value(true));

        mockMvc.perform(get("/api/v1/auth/rules/effective").with(authentication(eastOrgUser)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.minAge").value(13));

        String southKey = AuthRuleCache.buildEffectiveScopeKey("org-live", "in-south");
        String eastKey = AuthRuleCache.buildEffectiveScopeKey("org-live", "us-east");
        assertThat(redisTemplate.hasKey(southKey)).isTrue();
        assertThat(redisTemplate.hasKey(eastKey)).isTrue();

        // 4. Update REGION:in-south -> evicts only in-south entry; us-east stays cached; next read sees 18..85.
        mockMvc.perform(put("/api/v1/admin/auth/rules/REGION/in-south")
                        .with(authentication(adminAuth))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"minAge\":18,\"maxAge\":85,\"registrationEnabled\":false}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.scope").value("REGION"))
                .andExpect(jsonPath("$.minAge").value(18));

        assertThat(redisTemplate.hasKey(southKey)).isFalse();
        assertThat(redisTemplate.hasKey(eastKey)).isTrue();

        mockMvc.perform(get("/api/v1/auth/rules/effective").with(authentication(southOrgUser)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.minAge").value(18))
                .andExpect(jsonPath("$.maxAge").value(85))
                .andExpect(jsonPath("$.registrationEnabled").value(false));

        assertThat(auditLogRepository.findByTargetScopeAndTargetScopeIdOrderByCreatedAtDesc("REGION", "in-south"))
                .hasSize(1);
    }
}
