package com.circleup.location.integration;

import static org.assertj.core.api.Assertions.*;

import com.circleup.location.entity.LocationShareEntity;
import com.circleup.location.entity.PinEntity;
import com.circleup.location.entity.ShareType;
import com.circleup.location.grpc.TestMtlsCertSupport;
import com.circleup.location.grpc.LocationGrpcServer;
import com.circleup.common.grpc.MtlsChannelFactory;
import com.circleup.common.security.CurrentUser;
import com.circleup.proto.location.v1.GetRulesRequest;
import com.circleup.proto.location.v1.LocationServiceGrpc;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.reset;
import com.circleup.location.repository.LocationShareRepository;
import com.circleup.location.repository.PinRepository;
import com.circleup.location.rules.*;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = "circleup.grpc.port=0")
@ExtendWith(DockerRequiredInCiCondition.class)
@Testcontainers
class LocationIntegrationTest {
    @Container
    static final PostgreSQLContainer DB = new PostgreSQLContainer("postgres:16-alpine")
            .withDatabaseName("location_db").withUsername("location_user").withPassword(UUID.randomUUID().toString());
    @Container
    static final GenericContainer<?> REDIS = new GenericContainer<>("redis:7-alpine").withExposedPorts(6379);
    private static Path certDir;

    @DynamicPropertySource
    static void configure(DynamicPropertyRegistry registry) throws Exception {
        certDir = Files.createTempDirectory("location-integration");
        var certs = TestMtlsCertSupport.createBundle(certDir);
        registry.add("circleup.certs.dir", () -> certs.certsRoot().toString());
        registry.add("spring.datasource.url", DB::getJdbcUrl);
        registry.add("spring.datasource.username", DB::getUsername);
        registry.add("spring.datasource.password", DB::getPassword);
        registry.add("spring.data.redis.host", REDIS::getHost);
        registry.add("spring.data.redis.port", () -> REDIS.getMappedPort(6379));
    }

    @AfterAll
    static void cleanUp() {
        TestMtlsCertSupport.deleteRecursively(certDir);
    }

    private static final String GLOBAL = "location:rules:GLOBAL:GLOBAL";
    private static final LocationRuleValues DEFAULTS = new LocationRuleValues(true, 480, 2);
    private final UUID actor = UUID.randomUUID();
    @Autowired LocationRuleService service;
    @Autowired LocationAuditLogRepository audits;
    @Autowired LocationShareRepository shares;
    @Autowired PinRepository pins;
    @MockitoSpyBean StringRedisTemplate redis;
    @Autowired LocationGrpcServer grpc;
    @Autowired LocationRulesController controller;
    @Autowired JdbcTemplate sql;
    @Autowired TransactionTemplate tx;

    @Autowired com.circleup.location.service.ShareService lifecycle;
    @Autowired com.circleup.location.scheduler.ShareExpiryJob job;
    @org.springframework.test.context.bean.override.mockito.MockitoBean
    com.circleup.location.grpc.client.GroupClient groups;

    @Test
    void ownershipExpiryAndCache() {
        var user = new CurrentUser(actor, "USER", "south");
        var other = new CurrentUser(UUID.randomUUID(), "USER", "south");
        UUID group = UUID.randomUUID();
        org.mockito.Mockito.when(groups.isMember(group, actor)).thenReturn(true);
        var live = lifecycle.start(user, group, 15);
        String key = "location:share:" + live.id();
        assertThat(redis.getExpire(key)).isBetween(1L, 900L);
        var pin = lifecycle.pin(user, group, 1, 2, "sample");
        assertThat(pins.existsById(pin.id())).isTrue();
        assertThatThrownBy(() -> lifecycle.stop(other, live.id(), ShareType.LIVE))
                .isInstanceOf(org.springframework.web.server.ResponseStatusException.class);
        assertThatThrownBy(() -> lifecycle.stop(other, pin.id(), ShareType.PIN))
                .isInstanceOf(org.springframework.web.server.ResponseStatusException.class);
        sql.update("UPDATE location_shares SET started_at=now()-interval '2 minutes', expires_at=now()-interval '1 minute' WHERE id=?", live.id());
        assertThat(lifecycle.mine(user)).extracting(row -> row.id()).containsExactly(pin.id());
        job.run();
        job.run();
        assertThat(shares.findById(live.id()).orElseThrow().getStoppedAt()).isNotNull();
        assertThat(redis.hasKey(key)).isFalse();
        assertThat(pins.existsById(pin.id())).isTrue();
        lifecycle.stop(user, pin.id(), ShareType.PIN);
        assertThat(pins.existsById(pin.id())).isFalse();
        var replacement = lifecycle.start(user, group, 60);
        lifecycle.stop(user, replacement.id(), ShareType.LIVE);
        lifecycle.stop(user, replacement.id(), ShareType.LIVE);
        assertThat(redis.hasKey("location:share:" + replacement.id())).isFalse();
    }

    @Test
    void concurrentStartAndStop() throws Exception {
        var user = new CurrentUser(actor, "USER", "south");
        UUID group = UUID.randomUUID();
        org.mockito.Mockito.when(groups.isMember(group, actor)).thenReturn(true);
        var barrier = new CyclicBarrier(2);
        Callable<Integer> start = () -> {
            barrier.await(10, TimeUnit.SECONDS);
            try {
                lifecycle.start(user, group, 480);
                return 201;
            } catch (org.springframework.web.server.ResponseStatusException conflict) {
                return conflict.getStatusCode().value();
            }
        };
        try (var pool = Executors.newFixedThreadPool(2)) {
            var first = pool.submit(start);
            var second = pool.submit(start);
            assertThat(java.util.List.of(first.get(), second.get())).containsExactlyInAnyOrder(201, 409);
            var id = lifecycle.mine(user).getFirst().id();
            sql.update("UPDATE location_shares SET started_at=now()-interval '2 minutes', expires_at=now()-interval '1 minute' WHERE id=?", id);
            var manual = pool.submit(() -> lifecycle.stop(user, id, ShareType.LIVE));
            var scheduled = pool.submit(job::run);
            manual.get();
            scheduled.get();
            assertThat(shares.findById(id).orElseThrow().isActive()).isFalse();
            assertThat(redis.hasKey("location:share:" + id)).isFalse();
        }
    }

    @AfterEach
    void resetIsolatedFixtures() {
        sql.update("DELETE FROM audit_log");
        sql.update("DELETE FROM rules WHERE scope <> 'GLOBAL'");
        sql.update("UPDATE rules SET location_enabled=true, max_live_share_duration_minutes=480,"
                + " min_seconds_between_updates=2 WHERE scope='GLOBAL' AND updated_by IS NOT NULL");
        redis.delete(GLOBAL);
        redis.delete("location:rules:REGION:south");
        redis.delete("location:rules:ORG:team");
    }

    @Test
    void verifiesMigrationAndConstraints() {
        assertThat(sql.queryForObject("SELECT count(*) FROM flyway_schema_history WHERE version='1' AND success",
                Integer.class)).isOne();
        assertThat(sql.queryForList("SELECT tablename FROM pg_tables WHERE schemaname='public'", String.class))
                .contains("rules", "audit_log", "location_shares", "pins");
        assertThat(sql.queryForList("SELECT indexname FROM pg_indexes WHERE tablename='location_shares'", String.class))
                .contains("uq_location_active_live", "ix_location_expiry", "ix_location_active_group");
        assertThat(service.listRules()).singleElement().satisfies(row -> assertThat(row.values()).isEqualTo(DEFAULTS));
        sql.update("INSERT INTO rules(scope,scope_id,location_enabled) VALUES ('ORG','test',false)");
        assertThatThrownBy(() -> sql.update("INSERT INTO rules(scope,scope_id,location_enabled) VALUES ('ORG','test',false)"))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> sql.update("UPDATE rules SET location_enabled=NULL WHERE scope='GLOBAL'"))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> sql.update("UPDATE rules SET min_seconds_between_updates=0"))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> sql.update("UPDATE rules SET max_live_share_duration_minutes=-1"))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> sql.update("UPDATE rules SET scope_id='invalid' WHERE scope='GLOBAL'"))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void constrainsActiveLiveAndCoordinatesButAllowsMultiplePins() {
        UUID group = UUID.randomUUID();
        Instant now = Instant.now();
        var live = shares.saveAndFlush(new LocationShareEntity(actor, group, ShareType.LIVE, now, now.plusSeconds(60)));
        assertThat(shares.findByIdAndUserId(live.getId(), actor)).isPresent();
        assertThatThrownBy(() -> shares.saveAndFlush(new LocationShareEntity(actor, group, ShareType.LIVE,
                now, now.plusSeconds(10)))).isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> sql.update("UPDATE location_shares SET active=false WHERE id=?", live.getId()))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> sql.update("UPDATE location_shares SET expires_at=started_at WHERE id=?", live.getId()))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> sql.update("INSERT INTO pins(id,lat,lng) VALUES (?,0,0)", live.getId()))
                .isInstanceOf(DataIntegrityViolationException.class);
        tx.executeWithoutResult(status -> {
            for (int i = 0; i < 2; i++) {
                var share = shares.saveAndFlush(new LocationShareEntity(actor, group, ShareType.PIN, now, null));
                pins.saveAndFlush(new PinEntity(share, 90, -180, null));
            }
        });
        var groupPins = pins.findByShareGroupIdAndShareActiveTrue(group);
        assertThat(groupPins).hasSize(2);
        UUID id = groupPins.getFirst().getId();
        assertThatThrownBy(() -> sql.update("UPDATE pins SET lat=? WHERE id=?", 91, id))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> sql.update("UPDATE pins SET lng=? WHERE id=?", -181, id))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void changesAreImmediateAuditedAndInherited() {
        assertThat(service.effective("team", "south")).isEqualTo(DEFAULTS);
        assertThat(redis.getExpire(GLOBAL)).isBetween(1L, 900L);
        var before = Instant.now().minusSeconds(1);
        service.update(actor, "REGION", "south", new LocationRuleValues(false, null, null));
        service.update(actor, "ORG", "team", new LocationRuleValues(null, 30, null));
        assertThat(service.effective("team", "south")).isEqualTo(new LocationRuleValues(false, 30, 2));
        service.update(actor, "GLOBAL", "GLOBAL", new LocationRuleValues(true, 90, 4));
        assertThat(redis.hasKey(GLOBAL)).isFalse();
        assertThat(service.effective("team", "south")).isEqualTo(new LocationRuleValues(false, 30, 4));
        assertThat(service.effective(null, "south")).isEqualTo(new LocationRuleValues(false, 90, 4));
        assertThat(audits.findAll()).hasSize(3).anySatisfy(entry -> {
            assertThat(entry.getTargetScopeId()).isEqualTo("GLOBAL");
            assertThat(entry.getActorId()).isEqualTo(actor);
            assertThat(entry.getOldValue()).contains("480");
            assertThat(entry.getNewValue()).contains("90");
            assertThat(entry.getCreatedAt()).isAfter(before);
        });
    }

    @Test
    void grpcAndRestResolveTheSamePersistedRules() {
        service.update(actor, "REGION", "south", new LocationRuleValues(null, 45, 7));
        service.update(actor, "ORG", "team", new LocationRuleValues(false, null, null));
        var rest = controller.effective(new CurrentUser(actor, "USER", "south", "team"));
        try (var channels = MtlsChannelFactory.fromServiceDirectory(certDir.resolve("certs"), "group-service")) {
            var rpc = LocationServiceGrpc.newBlockingStub(channels.createChannel("localhost", grpc.boundPort()))
                    .withDeadlineAfter(10, TimeUnit.SECONDS)
                    .getRules(GetRulesRequest.newBuilder().setOrgId("team").setRegion("south").build());
            assertThat(rest).isEqualTo(new LocationRuleValues(false, 45, 7));
            assertThat(rpc.getLocationEnabled()).isEqualTo(rest.locationEnabled());
            assertThat(rpc.getMaxLiveShareDurationMinutes()).isEqualTo(rest.maxLiveShareDurationMinutes());
            assertThat(rpc.getMinSecondsBetweenUpdates()).isEqualTo(rest.minSecondsBetweenUpdates());
        }
    }

    @Test
    void failedEvictionRollsBackBothRuleAndAudit() {
        assertThat(service.effective(null, null)).isEqualTo(DEFAULTS);
        doThrow(new RedisConnectionFailureException("simulated outage")).when(redis).delete(GLOBAL);
        try {
            assertThatThrownBy(() -> service.update(actor, "GLOBAL", "GLOBAL", new LocationRuleValues(false, 15, 5)))
                    .isInstanceOf(RedisConnectionFailureException.class);
        } finally {
            reset(redis);
        }
        assertThat(service.listRules().getFirst().values()).isEqualTo(DEFAULTS);
        assertThat(audits.count()).isZero();
        assertThat(service.effective(null, null)).isEqualTo(DEFAULTS);
    }

    @Test
    void rollbackPublishesNeitherAuditNorDirtyCache() {
        service.effective(null, null);
        tx.executeWithoutResult(status -> {
            service.update(actor, "GLOBAL", "GLOBAL", new LocationRuleValues(false, 60, 4));
            assertThat(service.effective(null, null).locationEnabled()).isFalse();
            status.setRollbackOnly();
        });
        assertThat(service.effective(null, null)).isEqualTo(DEFAULTS);
        assertThat(audits.count()).isZero();
    }

    @Test
    void concurrentMissCannotRefillPreviousValueDuringWrite() throws Exception {
        service.effective(null, null);
        var updated = new LocationRuleValues(false, 20, 6);
        var started = new CountDownLatch(1);
        try (var pool = Executors.newSingleThreadExecutor()) {
            Future<LocationRuleValues> read = tx.execute(status -> {
                service.update(actor, "GLOBAL", "GLOBAL", updated);
                var future = pool.submit(() -> {
                    started.countDown();
                    return service.effective(null, null);
                });
                assertThatCode(() -> assertThat(started.await(5, TimeUnit.SECONDS)).isTrue()).doesNotThrowAnyException();
                assertThatThrownBy(() -> future.get(300, TimeUnit.MILLISECONDS)).isInstanceOf(TimeoutException.class);
                return future;
            });
            assertThat(read.get(10, TimeUnit.SECONDS)).isEqualTo(updated);
            assertThat(service.effective(null, null)).isEqualTo(updated);
        }
    }
}
