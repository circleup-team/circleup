package com.circleup.location;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.circleup.common.security.CurrentUser;
import com.circleup.location.entity.*;
import com.circleup.location.grpc.client.GroupClient;
import com.circleup.location.repository.*;
import com.circleup.location.rules.*;
import com.circleup.location.service.*;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.web.server.ResponseStatusException;

class ShareServiceTest {
    final UUID group = UUID.randomUUID();
    final CurrentUser user = new CurrentUser(UUID.randomUUID(), "USER", "south", "org");
    final Instant now = Instant.parse("2026-12-22T10:00:00Z");
    final LocationShareRepository shares = mock(LocationShareRepository.class);
    final PinRepository pins = mock(PinRepository.class);
    final LocationRuleService rules = mock(LocationRuleService.class);
    final GroupClient groups = mock(GroupClient.class);
    final SessionCache cache = mock(SessionCache.class);
    final ApplicationEventPublisher events = mock(ApplicationEventPublisher.class);
    final ShareService service = new ShareService(shares, pins, groups, rules, cache,
            Clock.fixed(now, ZoneOffset.UTC), events);

    @Test
    void membershipAndDisablementPrecedeWrites() {
        assertThatThrownBy(() -> service.start(user, group, 15)).isInstanceOf(AccessDeniedException.class);
        assertThatThrownBy(() -> service.pin(user, group, 1, 2, null)).isInstanceOf(AccessDeniedException.class);
        when(groups.isMember(group, user.userId())).thenReturn(true);
        when(rules.requireEnabled("org", "south")).thenThrow(new LocationRuleViolation("FEATURE_DISABLED", "Disabled"));
        assertThatThrownBy(() -> service.pin(user, group, 1, 2, null)).isInstanceOf(LocationRuleViolation.class);
        verifyNoInteractions(shares, pins, cache);
    }

    @Test
    void acceptsPresetsAndCustomAcrossGroups() {
        for (int minutes : List.of(1, 15, 37, 60, 480)) {
            UUID next = UUID.randomUUID();
            when(groups.isMember(next, user.userId())).thenReturn(true);
            var row = service.start(user, next, minutes);
            verify(rules).validateDuration("org", "south", minutes);
            assertThat(row.startedAt()).isEqualTo(now);
            assertThat(row.expiresAt()).isEqualTo(now.plusSeconds(minutes * 60L));
            assertThat(row.groupId()).isEqualTo(next);
        }
    }

    @Test
    void groupAdminsDeletePinsOfOthersButNeverStopTheirLiveShares() {
        UUID owner = UUID.randomUUID();
        UUID pinId = UUID.randomUUID();
        UUID liveId = UUID.randomUUID();
        var pin = new LocationShareEntity(owner, group, ShareType.PIN, now, null);
        var live = new LocationShareEntity(owner, group, ShareType.LIVE, now, now.plusSeconds(60));
        when(shares.findByIdAndType(pinId, ShareType.PIN)).thenReturn(Optional.of(pin));
        assertThatThrownBy(() -> service.stop(user, pinId, ShareType.PIN)).isInstanceOf(ResponseStatusException.class);
        assertThat(pin.isActive()).isTrue();
        when(groups.isAdmin(group, user.userId())).thenReturn(true);
        assertThatThrownBy(() -> service.stop(user, liveId, ShareType.LIVE)).isInstanceOf(ResponseStatusException.class);
        assertThat(live.isActive()).isTrue();
        service.stop(user, pinId, ShareType.PIN);
        assertThat(pin.isActive()).isFalse();
        verify(events).publishEvent(new ShareEnded(null, group, owner, now));
    }

    @Test
    void cleanupStopsOnlyMatchingRowsAndPublishesOncePerShare() {
        var live = new LocationShareEntity(user.userId(), group, ShareType.LIVE, now, now.plusSeconds(60));
        var pin = new LocationShareEntity(user.userId(), group, ShareType.PIN, now, null);
        var peer = new LocationShareEntity(UUID.randomUUID(), group, ShareType.PIN, now, null);
        when(shares.findByGroupIdAndActiveTrueOrderById(group)).thenReturn(List.of(live, pin, peer));
        assertThat(service.stopGroup(group, user.userId())).isEqualTo(new ShareService.Stopped(2, now));
        assertThat(peer.isActive()).isTrue();
        assertThat(service.stopGroup(group, user.userId()).count()).isZero();
        assertThat(service.stopGroup(group, null).count()).isOne();
        assertThat(service.stopGroup(group, null).count()).isZero();
        verify(events, times(3)).publishEvent(any(ShareEnded.class));
        verify(pins, times(2)).deleteById(null);
    }

    @Test
    void expiresAtBoundaryAndPublishesOnce() {
        var row = new LocationShareEntity(user.userId(), group, ShareType.LIVE, now.minusSeconds(60), now);
        when(shares.lockExpired(now)).thenReturn(List.of(row)).thenReturn(List.of());
        assertThat(service.expireBatch()).isOne();
        assertThat(service.expireBatch()).isZero();
        assertThat(row.isActive()).isFalse();
        assertThat(row.getStoppedAt()).isEqualTo(now);
        verify(events).publishEvent(new ShareEnded(null, group, user.userId(), now));
        verifyNoInteractions(groups, rules, pins);
    }
}
