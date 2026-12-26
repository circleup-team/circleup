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
import java.util.Map;
import java.util.Set;
import com.circleup.location.service.LocationMapService;
import com.circleup.proto.auth.v1.UserSummary;
import com.circleup.proto.auth.v1.UserStatus;
import static org.mockito.Mockito.when;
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

    @Autowired LocationMapService maps;
    @org.springframework.test.context.bean.override.mockito.MockitoBean
    com.circleup.location.grpc.client.AuthClient auth;

    private UserSummary profile(UUID id, String org, String region) {
        return UserSummary.newBuilder().setUserId(id.toString()).setName("Synthetic")
                .setOrgId(org).setRegion(region).setStatus(UserStatus.USER_STATUS_ACTIVE).build();
    }

    @Test void currentMapAndGroupCleanup() {
        UUID group = UUID.randomUUID(), other = UUID.randomUUID(), peer = UUID.randomUUID();
        var owner = new CurrentUser(actor, "USER", "south");
        var viewer = new CurrentUser(peer, "USER", "south");
        when(groups.isMember(group, actor)).thenReturn(true);
        when(groups.isMember(group, peer)).thenReturn(true);
        when(groups.isMember(other, actor)).thenReturn(true);
        when(groups.memberIds(group)).thenReturn(Set.of(actor.toString(), peer.toString()));
        when(auth.profiles(Set.of(actor, peer))).thenReturn(Map.of(actor, profile(actor, "a", "south"),
                peer, profile(peer, "b", "south")));
        var live = lifecycle.start(owner, group, 15);
        var pin = lifecycle.pin(owner, group, 3, 4, "meeting");
        var kept = lifecycle.pin(viewer, group, 5, 6, "peer");
        var outside = lifecycle.pin(owner, other, 7, 8, "outside");
        assertThat(maps.map(viewer, group)).extracting(LocationMapService.Marker::shareId)
                .containsExactlyInAnyOrder(pin.id(), kept.id());
        assertThat(positions.update(owner, live.id(), 1.25, 2.5)).isTrue();
        var markers = maps.map(viewer, group);
        assertThat(markers).hasSize(3).allMatch(m -> m.name().equals("Synthetic"));
        assertThat(markers).anySatisfy(m -> {
            assertThat(m.shareId()).isEqualTo(live.id());
            assertThat(m.lat()).isCloseTo(1.25, within(0.00001));
            assertThat(m.lng()).isCloseTo(2.5, within(0.00001));
        });
        assertThat(markers).anyMatch(m -> "meeting".equals(m.label()) && m.lat() == 3);
        when(groups.memberIds(group)).thenReturn(Set.of(peer.toString()));
        when(groups.isMember(group, actor)).thenReturn(false);
        assertThat(maps.map(viewer, group)).extracting(LocationMapService.Marker::shareId).containsExactly(kept.id());
        assertThatThrownBy(() -> maps.map(owner, group)).isInstanceOf(org.springframework.security.access.AccessDeniedException.class);
        assertThatThrownBy(() -> positions.update(owner, live.id(), 1, 2))
                .isInstanceOf(org.springframework.security.access.AccessDeniedException.class);
        assertThat(lifecycle.stopGroup(group, actor).count()).isEqualTo(2);
        assertThat(lifecycle.stopGroup(group, actor).count()).isZero();
        assertThat(redis.hasKey("location:share:" + live.id())).isFalse();
        assertThat(redis.hasKey("location:pos:" + group)).isFalse();
        assertThat(pins.existsById(pin.id())).isFalse();
        assertThat(pins.existsById(kept.id())).isTrue();
        assertThat(lifecycle.stopGroup(group, null).count()).isOne();
        assertThat(lifecycle.stopGroup(group, null).count()).isZero();
        assertThat(pins.existsById(outside.id())).isTrue();
        lifecycle.stopGroup(other, null);
    }

    @Test void concurrentGroupCleanupCannotResurrectLivePosition() throws Exception {
        UUID group = UUID.randomUUID();
        var user = new CurrentUser(actor, "USER", "south");
        when(groups.isMember(group, actor)).thenReturn(true);
        var live = lifecycle.start(user, group, 15);
        var barrier = new CyclicBarrier(2);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var upload = pool.submit(() -> {
                barrier.await(10, TimeUnit.SECONDS);
                try {
                    assertThat(positions.update(user, live.id(), 1, 2)).isTrue();
                } catch (org.springframework.web.server.ResponseStatusException stopped) {
                    assertThat(stopped.getStatusCode().value()).isEqualTo(410);
                }
                return true;
            });
            barrier.await(10, TimeUnit.SECONDS);
            assertThat(lifecycle.stopGroup(group, actor).count()).isOne();
            upload.get(15, TimeUnit.SECONDS);
        }
        assertThat(redis.hasKey("location:pos:" + group)).isFalse();
        assertThat(redis.hasKey("location:share:" + live.id())).isFalse();
    }

    @Test void expiredAndStoppedRowsHideStaleGeo() {
        UUID group = UUID.randomUUID();
        var user = new CurrentUser(actor, "USER", "south");
        when(groups.isMember(group, actor)).thenReturn(true);
        when(groups.memberIds(group)).thenReturn(Set.of(actor.toString()));
        when(auth.profiles(Set.of(actor))).thenReturn(Map.of(actor, profile(actor, "a", "south")));
        var live = lifecycle.start(user, group, 15);
        positions.update(user, live.id(), 1, 2);
        assertThat(maps.map(user, group)).hasSize(1);
        sql.update("UPDATE location_shares SET started_at=now()-interval '2 minutes', expires_at=now()-interval '1 minute' WHERE id=?", live.id());
        assertThat(maps.map(user, group)).isEmpty();
        lifecycle.stopGroup(group, null);
        redis.opsForGeo().add("location:pos:" + group, new org.springframework.data.geo.Point(2, 1), live.id().toString());
        assertThat(maps.map(user, group)).isEmpty();
        redis.delete("location:pos:" + group);
    }

    @Test void effectiveDisablementPreservesOverridesAndNeverRevives() {
        UUID group = UUID.randomUUID(), peer = UUID.randomUUID(), north = UUID.randomUUID();
        var one = new CurrentUser(actor, "USER", "south", "team");
        var two = new CurrentUser(peer, "USER", "south", "other");
        var three = new CurrentUser(north, "USER", "north", "other");
        for (var user : java.util.List.of(one, two, three)) when(groups.isMember(group, user.userId())).thenReturn(true);
        var first = lifecycle.start(one, group, 15);
        var second = lifecycle.pin(two, group, 1, 2, "two");
        var third = lifecycle.start(three, group, 15);
        var records = Map.of(actor, profile(actor, "team", "south"), peer, profile(peer, "other", "south"),
                north, profile(north, "other", "north"));
        when(auth.profiles(org.mockito.ArgumentMatchers.anySet())).thenReturn(records);
        service.update(actor, "ORG", "team", new LocationRuleValues(true, null, null));
        service.update(actor, "REGION", "south", new LocationRuleValues(false, null, null));
        assertThat(pins.existsById(second.id())).isFalse();
        assertThat(shares.findById(first.id()).orElseThrow().isActive()).isTrue();
        assertThat(shares.findById(third.id()).orElseThrow().isActive()).isTrue();
        service.update(actor, "ORG", "team", new LocationRuleValues(false, null, null));
        assertThat(redis.hasKey("location:share:" + first.id())).isFalse();
        service.update(actor, "GLOBAL", "GLOBAL", new LocationRuleValues(false, 480, 2));
        assertThat(redis.hasKey("location:share:" + third.id())).isFalse();
        service.update(actor, "GLOBAL", "GLOBAL", DEFAULTS);
        assertThat(shares.findById(third.id()).orElseThrow().isActive()).isFalse();
    }

    @Autowired com.circleup.location.service.PositionService positions;
    @Autowired com.circleup.location.service.PositionStream stream;
    @Autowired
    @org.springframework.beans.factory.annotation.Qualifier("locationListener")
    org.springframework.data.redis.listener.RedisMessageListenerContainer listener;

    @Test
    void onlyAcceptedPositionsAndCommittedEndsReachChannel() throws Exception {
        var user = new CurrentUser(actor, "USER", "south");
        UUID group = UUID.randomUUID();
        org.mockito.Mockito.when(groups.isMember(group, actor)).thenReturn(true);
        var live = lifecycle.start(user, group, 15);
        var events = new LinkedBlockingQueue<String>();
        org.springframework.data.redis.connection.MessageListener probe = (message, pattern) ->
                events.add(new String(message.getBody(), java.nio.charset.StandardCharsets.UTF_8));
        var topic = new org.springframework.data.redis.listener.ChannelTopic("location:group:" + group);
        listener.addMessageListener(probe, topic);
        try {
            assertThat(positions.update(user, live.id(), 1, 2)).isTrue();
            assertThat(positions.update(user, live.id(), 3, 4)).isFalse();
            assertThat(events.poll(3, TimeUnit.SECONDS)).contains("POSITION", live.id().toString());
            tx.executeWithoutResult(status -> {
                lifecycle.stop(user, live.id(), ShareType.LIVE);
                status.setRollbackOnly();
            });
            assertThat(events.poll(300, TimeUnit.MILLISECONDS)).isNull();
            lifecycle.stop(user, live.id(), ShareType.LIVE);
            assertThat(events.poll(3, TimeUnit.SECONDS)).contains("SHARE_ENDED", live.id().toString());
            var next = lifecycle.start(user, group, 15);
            sql.update("UPDATE location_shares SET started_at=now()-interval '2 minutes', expires_at=now()-interval '1 minute' WHERE id=?", next.id());
            job.run();
            assertThat(events.poll(3, TimeUnit.SECONDS)).contains("SHARE_ENDED", next.id().toString());
        } finally {
            listener.removeMessageListener(probe, topic);
        }
    }

    @Test
    void throttleGeoAndReplacementIsolation() throws Exception {
        var user = new CurrentUser(actor, "USER", "south");
        UUID group = UUID.randomUUID();
        org.mockito.Mockito.when(groups.isMember(group, actor)).thenReturn(true);
        var live = lifecycle.start(user, group, 15);
        var pin = lifecycle.pin(user, group, 1, 2, "sample");
        assertThatThrownBy(() -> positions.update(user, pin.id(), 1, 2))
                .isInstanceOf(org.springframework.web.server.ResponseStatusException.class);
        assertThatThrownBy(() -> positions.update(new CurrentUser(UUID.randomUUID(), "USER", "south"),
                live.id(), 1, 2)).isInstanceOf(org.springframework.web.server.ResponseStatusException.class);
        var barrier = new CyclicBarrier(2);
        Callable<Boolean> send = () -> {
            barrier.await(10, TimeUnit.SECONDS);
            return positions.update(user, live.id(), 1.25, 2.5);
        };
        try (var pool = Executors.newFixedThreadPool(2)) {
            var a = pool.submit(send);
            var b = pool.submit(send);
            assertThat(a.get()).isNotEqualTo(b.get());
        }
        String key = "location:pos:" + group;
        assertThat(positions.update(user, live.id(), 3, 4)).isFalse();
        var point = redis.opsForGeo().position(key, live.id().toString()).getFirst();
        assertThat(point.getX()).isCloseTo(2.5, within(0.00001));
        assertThat(point.getY()).isCloseTo(1.25, within(0.00001));
        Thread.sleep(2100);
        assertThat(positions.update(user, live.id(), 3, 4)).isTrue();
        lifecycle.stop(user, live.id(), ShareType.LIVE);
        assertThat(redis.hasKey(key)).isFalse();
        var next = lifecycle.start(user, group, 15);
        Thread.sleep(2100);
        assertThat(positions.update(user, next.id(), 3, 4)).isTrue();
        stream.ended(new com.circleup.location.service.ShareEnded(live.id(), group, actor, Instant.now()));
        assertThat(redis.opsForZSet().range(key, 0, -1)).containsExactly(next.id().toString());
        lifecycle.stop(user, next.id(), ShareType.LIVE);
        lifecycle.stop(user, pin.id(), ShareType.PIN);
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(booleans = {false, true})
    void endRacingWithPositionCannotResurrect(boolean expiry) throws Exception {
        var user = new CurrentUser(actor, "USER", "south");
        UUID group = UUID.randomUUID();
        org.mockito.Mockito.when(groups.isMember(group, actor)).thenReturn(true);
        var live = lifecycle.start(user, group, 15);
        var barrier = new CyclicBarrier(2);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var update = pool.submit(() -> {
                barrier.await(10, TimeUnit.SECONDS);
                try {
                    assertThat(positions.update(user, live.id(), 1, 2)).isTrue();
                } catch (org.springframework.web.server.ResponseStatusException denied) {
                    assertThat(denied.getStatusCode().value()).isEqualTo(410);
                }
                return true;
            });
            barrier.await(10, TimeUnit.SECONDS);
            if (expiry) {
                sql.update("UPDATE location_shares SET started_at=now()-interval '2 minutes', expires_at=now()-interval '1 minute' WHERE id=?", live.id());
                job.run();
            } else {
                lifecycle.stop(user, live.id(), ShareType.LIVE);
            }
            update.get(15, TimeUnit.SECONDS);
        }
        if (expiry) job.run(); // SKIP LOCKED may defer the row until the next pass.
        assertThat(redis.hasKey("location:pos:" + group)).isFalse();
        assertThat(redis.hasKey("location:share:" + live.id())).isFalse();
        assertThatThrownBy(() -> positions.update(user, live.id(), 1, 2))
                .isInstanceOf(org.springframework.web.server.ResponseStatusException.class);
    }

    @Test
    void tcLoc01OverLimitCreatesNoShare() {
        UUID group = UUID.randomUUID();
        org.mockito.Mockito.when(groups.isMember(group, actor)).thenReturn(true);
        var user = new CurrentUser(actor, "USER", "south");
        int max = service.effective(null, "south").maxLiveShareDurationMinutes();
        assertThatThrownBy(() -> lifecycle.start(user, group, max + 1))
                .isInstanceOf(com.circleup.location.rules.LocationRuleViolation.class);
        var afterRejection = tx.execute(status -> shares.findByGroupIdAndActiveTrue(group));
        assertThat(afterRejection).isEmpty();
        var boundary = lifecycle.start(user, group, max);
        assertThat(boundary.id()).isNotNull();
        lifecycle.stop(user, boundary.id(), ShareType.LIVE);
    }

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
        // TC-LOC-04: the active group query retains the pin but drops the expired LIVE row.
        var afterExpiry = tx.execute(status -> shares.findByGroupIdAndActiveTrue(group));
        assertThat(afterExpiry)
                .extracting(LocationShareEntity::getId).containsExactly(pin.id());
        assertThat(redis.hasKey(key)).isFalse();
        assertThat(pins.existsById(pin.id())).isTrue();
        lifecycle.stop(user, pin.id(), ShareType.PIN);
        assertThat(pins.existsById(pin.id())).isFalse();
        var moderated = lifecycle.pin(user, group, 1, 2, null);
        org.mockito.Mockito.when(groups.isAdmin(group, other.userId())).thenReturn(true);
        lifecycle.stop(other, moderated.id(), ShareType.PIN);
        assertThat(pins.existsById(moderated.id())).isFalse();
        var replacement = lifecycle.start(user, group, 60);
        lifecycle.stop(user, replacement.id(), ShareType.LIVE);
        lifecycle.stop(user, replacement.id(), ShareType.LIVE);
        assertThat(redis.hasKey("location:share:" + replacement.id())).isFalse();
    }

    @Test
    void stopGroupSharesEndsOneMemberOrTheWholeGroupOnly() {
        var leaver = new CurrentUser(actor, "USER", "south");
        var stayer = new CurrentUser(UUID.randomUUID(), "USER", "south");
        UUID group = UUID.randomUUID();
        UUID otherGroup = UUID.randomUUID();
        org.mockito.Mockito.when(groups.isMember(org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.any()))
                .thenReturn(true);
        var leaverLive = lifecycle.start(leaver, group, 15);
        var leaverPin = lifecycle.pin(leaver, group, 1, 2, "meet here");
        var leaverElsewhere = lifecycle.start(leaver, otherGroup, 15);
        var stayerLive = lifecycle.start(stayer, group, 15);

        // A member leaves: only their shares in that group end, and their pin is deleted.
        assertThat(lifecycle.stopGroupShares(group, actor)).isEqualTo(2);
        assertThat(shares.findById(leaverLive.id()).orElseThrow().isActive()).isFalse();
        assertThat(shares.findById(leaverPin.id()).orElseThrow().isActive()).isFalse();
        assertThat(pins.existsById(leaverPin.id())).isFalse();
        assertThat(redis.hasKey("location:share:" + leaverLive.id())).isFalse();
        assertThat(shares.findById(stayerLive.id()).orElseThrow().isActive()).isTrue();
        assertThat(shares.findById(leaverElsewhere.id()).orElseThrow().isActive()).isTrue();
        assertThat(lifecycle.stopGroupShares(group, actor)).isZero();

        // The group is deleted: everyone's shares in it end, other groups are untouched.
        assertThat(lifecycle.stopGroupShares(group, null)).isEqualTo(1);
        assertThat(shares.findById(stayerLive.id()).orElseThrow().isActive()).isFalse();
        assertThat(shares.findById(leaverElsewhere.id()).orElseThrow().isActive()).isTrue();
        lifecycle.stop(leaver, leaverElsewhere.id(), ShareType.LIVE);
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
        sql.update("DELETE FROM pins");
        sql.update("DELETE FROM location_shares");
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
    void transactionalLookupResolvesOnlyMatchingScopesAndSeesLocalWrites() {
        tx.executeWithoutResult(status -> {
            service.update(actor, "REGION", "south", new LocationRuleValues(false, 45, null));
            service.update(actor, "ORG", "team", new LocationRuleValues(true, null, 7));
            assertThat(service.effective("team", "south")).isEqualTo(new LocationRuleValues(true, 45, 7));
            assertThat(service.effective("other", "south")).isEqualTo(new LocationRuleValues(false, 45, 2));
            assertThat(service.effective("team", null)).isEqualTo(new LocationRuleValues(true, 480, 7));
            assertThat(service.effective(null, null)).isEqualTo(DEFAULTS);
            status.setRollbackOnly();
        });
        assertThat(service.effective("team", "south")).isEqualTo(DEFAULTS);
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
