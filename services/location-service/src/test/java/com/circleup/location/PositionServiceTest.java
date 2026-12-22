package com.circleup.location;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import com.circleup.common.security.CurrentUser;
import com.circleup.location.entity.*;
import com.circleup.location.grpc.client.GroupClient;
import com.circleup.location.repository.LocationShareRepository;
import com.circleup.location.rules.*;
import com.circleup.location.service.*;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.web.server.ResponseStatusException;

class PositionServiceTest {
    final UUID id = UUID.randomUUID(), group = UUID.randomUUID();
    final CurrentUser user = new CurrentUser(UUID.randomUUID(), "USER", "south", "org");
    final LocationShareRepository shares = mock(LocationShareRepository.class);
    final GroupClient groups = mock(GroupClient.class);
    final LocationRuleService rules = mock(LocationRuleService.class);
    final PositionStream stream = mock(PositionStream.class);
    final Instant now = Instant.now();
    final PositionService service = new PositionService(shares, groups, rules, stream,
            Clock.fixed(now, ZoneOffset.UTC));

    void live(Instant expiry, boolean stopped) {
        var row = new LocationShareEntity(user.userId(), group, ShareType.LIVE, now.minusSeconds(60), expiry);
        if (stopped) row.stop(now);
        when(shares.findByIdAndUserIdAndType(id, user.userId(), ShareType.LIVE)).thenReturn(Optional.of(row));
    }

    @Test void bounds() {
        for (double value : new double[]{Double.NaN, Double.POSITIVE_INFINITY, -181, 181}) {
            assertThatThrownBy(() -> service.update(user, id, 0, value)).isInstanceOf(ResponseStatusException.class);
            assertThatThrownBy(() -> service.update(user, id, value, 0)).isInstanceOf(ResponseStatusException.class);
        }
        assertThatThrownBy(() -> service.update(user, id, 86, 0)).isInstanceOf(ResponseStatusException.class);
        verifyNoInteractions(shares, stream);
    }

    @Test void rejectsWithoutConsumingAllowance() {
        assertThatThrownBy(() -> service.update(user, id, 1, 2)).isInstanceOf(ResponseStatusException.class);
        verify(shares).findByIdAndUserIdAndType(id, user.userId(), ShareType.LIVE);
        live(now, false);
        assertThatThrownBy(() -> service.update(user, id, 1, 2)).isInstanceOf(ResponseStatusException.class);
        live(now.plusSeconds(60), true);
        assertThatThrownBy(() -> service.update(user, id, 1, 2)).isInstanceOf(ResponseStatusException.class);
        live(now.plusSeconds(60), false);
        assertThatThrownBy(() -> service.update(user, id, 1, 2)).isInstanceOf(AccessDeniedException.class);
        when(groups.isMember(group, user.userId())).thenReturn(true);
        when(rules.requireEnabled("org", "south")).thenThrow(new LocationRuleViolation("disabled", "disabled"));
        assertThatThrownBy(() -> service.update(user, id, 1, 2)).isInstanceOf(LocationRuleViolation.class);
        verifyNoInteractions(stream);
    }

    @Test void redisFailureReturnsUnavailable() {
        var redis = mock(org.springframework.data.redis.core.StringRedisTemplate.class, invocation -> {
            throw new org.springframework.data.redis.RedisConnectionFailureException("offline");
        });
        var publisher = new PositionStream(redis, new tools.jackson.databind.ObjectMapper());
        assertThatThrownBy(() -> publisher.accept(id, group, user.userId(), 1, 2, 2))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        ex -> assertThat(ex.getStatusCode().value()).isEqualTo(503));
    }

    @Test void scopedInterval() {
        live(now.plusSeconds(60), false);
        when(groups.isMember(group, user.userId())).thenReturn(true);
        when(rules.requireEnabled("org", "south")).thenReturn(new LocationRuleValues(true, 480, 7));
        when(stream.accept(id, group, user.userId(), 1, 2, 7)).thenReturn(true, false, true);
        assertThat(service.update(user, id, 1, 2)).isTrue();
        assertThat(service.update(user, id, 1, 2)).isFalse();
        assertThat(service.update(user, id, 1, 2)).isTrue();
    }
}
