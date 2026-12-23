package com.circleup.location;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import com.circleup.common.security.CurrentUser;
import com.circleup.location.entity.*;
import com.circleup.location.grpc.client.*;
import com.circleup.location.repository.*;
import com.circleup.location.rules.*;
import com.circleup.location.service.*;
import com.circleup.proto.auth.v1.UserStatus;
import com.circleup.proto.auth.v1.UserSummary;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.data.geo.Point;
import org.springframework.data.redis.core.*;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.web.server.ResponseStatusException;

class LocationMapServiceTest {
    final UUID group = UUID.randomUUID(), owner = UUID.randomUUID(), id = UUID.randomUUID();
    final CurrentUser viewer = new CurrentUser(UUID.randomUUID(), "ADMIN", "south");
    final LocationShareRepository shares = mock(LocationShareRepository.class);
    final PinRepository pins = mock(PinRepository.class);
    final AuthClient auth = mock(AuthClient.class);
    final GroupClient groups = mock(GroupClient.class);
    final LocationRuleService rules = mock(LocationRuleService.class);
    final StringRedisTemplate redis = mock(StringRedisTemplate.class);
    final LocationMapService maps = new LocationMapService(shares, pins, auth, groups, rules,
            mock(ShareService.class), redis, Clock.systemUTC());
    final UserSummary profile = UserSummary.newBuilder().setUserId(owner.toString()).setName("Sample")
            .setRegion("south").setStatus(UserStatus.USER_STATUS_ACTIVE).build();
    final LocationShareEntity live = mock(LocationShareEntity.class);
    @SuppressWarnings("unchecked")
    final GeoOperations<String, String> geo = mock(GeoOperations.class);

    @BeforeEach void prepare() {
        when(live.getId()).thenReturn(id);
        when(live.getGroupId()).thenReturn(group);
        when(live.getUserId()).thenReturn(owner);
        when(live.isActive()).thenReturn(true);
        when(live.getType()).thenReturn(ShareType.LIVE);
        when(live.getExpiresAt()).thenReturn(Instant.now().plusSeconds(300));
        when(shares.findByGroupIdAndActiveTrue(group)).thenReturn(List.of(live));
        when(groups.isMember(group, viewer.userId())).thenReturn(true);
        when(groups.memberIds(group)).thenReturn(Set.of(viewer.userId().toString(), owner.toString()));
        when(auth.profiles(Set.of(owner))).thenReturn(Map.of(owner, profile));
        when(rules.effective(null, "south")).thenReturn(new LocationRuleValues(true, 480, 2));
        when(redis.opsForGeo()).thenReturn(geo);
        when(geo.position("location:pos:" + group, id.toString())).thenReturn(List.of(new Point(2, 1)));
    }

    @Test void currentMarkerAndPending() {
        assertThat(maps.map(viewer, group)).containsExactly(new LocationMapService.Marker(
                id, owner, "Sample", ShareType.LIVE, 1, 2, null, live.getExpiresAt()));
        when(geo.position("location:pos:" + group, id.toString())).thenReturn(Collections.singletonList(null));
        assertThat(maps.map(viewer, group)).isEmpty();
    }

    @Test void noAdminBypassOrRevokedViewer() {
        when(groups.isMember(group, viewer.userId())).thenReturn(false, true);
        when(groups.memberIds(group)).thenReturn(Set.of(owner.toString()));
        for (int i = 0; i < 2; i++) assertThatThrownBy(() -> maps.map(viewer, group))
                .isInstanceOf(AccessDeniedException.class);
    }

    @Test void missingBlockedOrRemovedOwner() {
        when(auth.profiles(Set.of(owner))).thenReturn(Map.of(), Map.of(owner,
                profile.toBuilder().setStatus(UserStatus.USER_STATUS_BLOCKED).build()), Map.of(owner, profile));
        assertThat(maps.map(viewer, group)).isEmpty();
        assertThat(maps.map(viewer, group)).isEmpty();
        when(groups.memberIds(group)).thenReturn(Set.of(viewer.userId().toString()));
        assertThat(maps.map(viewer, group)).isEmpty();
    }

    @Test void rejectStaleAndCrossGroupRows() {
        when(live.isActive()).thenReturn(false, true, true);
        when(live.getGroupId()).thenReturn(UUID.randomUUID(), group);
        when(live.getExpiresAt()).thenReturn(Instant.EPOCH);
        for (int i = 0; i < 3; i++) assertThat(maps.map(viewer, group)).isEmpty();
        verifyNoInteractions(auth, redis);
    }

    @Test void disablementUsesTrustedScopesAndStopsOnlyEffectiveMatches() {
        var lifecycle = new ShareService(shares, pins, groups, rules, mock(SessionCache.class),
                Clock.systemUTC(), mock(org.springframework.context.ApplicationEventPublisher.class));
        var service = new LocationMapService(shares, pins, auth, groups, rules, lifecycle, redis, Clock.systemUTC());
        var first = new LocationShareEntity(owner, group, ShareType.LIVE, Instant.EPOCH, Instant.now().plusSeconds(60));
        var other = new LocationShareEntity(viewer.userId(), group, ShareType.LIVE, Instant.EPOCH, Instant.now().plusSeconds(60));
        when(shares.findByActiveTrueOrderById()).thenReturn(List.of(first, other));
        when(auth.profiles(Set.of(owner, viewer.userId()))).thenReturn(Map.of(owner, profile,
                viewer.userId(), profile.toBuilder().setUserId(viewer.userId().toString()).setOrgId("team").build()));
        when(rules.effective(null, "south")).thenReturn(new LocationRuleValues(false, 480, 2));
        when(rules.effective("team", "south")).thenReturn(new LocationRuleValues(true, 480, 2));
        service.enforce(new LocationRuleService.EnablementChanged(com.circleup.common.rules.RuleScope.REGION, "north"));
        assertThat(first.isActive()).isTrue();
        service.enforce(new LocationRuleService.EnablementChanged(com.circleup.common.rules.RuleScope.REGION, "south"));
        assertThat(first.isActive()).isFalse();
        assertThat(other.isActive()).isTrue();
        when(rules.effective("team", "south")).thenReturn(new LocationRuleValues(false, 480, 2));
        service.enforce(new LocationRuleService.EnablementChanged(com.circleup.common.rules.RuleScope.ORG, "team"));
        assertThat(other.isActive()).isFalse();
    }

    @Test void outagesFailClosed() {
        var unavailable = new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        when(groups.isMember(group, viewer.userId())).thenThrow(unavailable).thenReturn(true);
        when(auth.profiles(Set.of(owner))).thenThrow(unavailable).thenReturn(Map.of(owner, profile));
        when(redis.opsForGeo()).thenThrow(new IllegalStateException());
        for (int i = 0; i < 3; i++) assertThatThrownBy(() -> maps.map(viewer, group))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        ex -> assertThat(ex.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
    }
}
