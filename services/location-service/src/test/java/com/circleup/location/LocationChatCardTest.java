package com.circleup.location;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.common.security.CurrentUser;
import com.circleup.location.entity.LocationShareEntity;
import com.circleup.location.entity.ShareType;
import com.circleup.location.grpc.client.ChatClient;
import com.circleup.location.grpc.client.GroupClient;
import com.circleup.location.repository.LocationShareRepository;
import com.circleup.location.repository.PinRepository;
import com.circleup.location.rules.LocationRuleService;
import com.circleup.location.service.LocationChatCardListener;
import com.circleup.location.service.LocationShared;
import com.circleup.location.service.SessionCache;
import com.circleup.location.service.ShareService;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.context.ApplicationEventPublisher;

class LocationChatCardTest {

    @Test
    void previewsNeverExposeCoordinatesAndFormatDurationsCleanly() {
        UUID share = UUID.randomUUID();
        UUID group = UUID.randomUUID();
        UUID user = UUID.randomUUID();

        assertThat(ChatClient.previewFor(new LocationShared(share, group, user, "org", "in-south",
                ShareType.LIVE, 15, null))).isEqualTo("Live location · 15 min");
        assertThat(ChatClient.previewFor(new LocationShared(share, group, user, "org", "in-south",
                ShareType.LIVE, 60, null))).isEqualTo("Live location · 1 hour");
        assertThat(ChatClient.previewFor(new LocationShared(share, group, user, "org", "in-south",
                ShareType.LIVE, 480, null))).isEqualTo("Live location · 8 hours");
        assertThat(ChatClient.previewFor(new LocationShared(share, group, user, "org", "in-south",
                ShareType.PIN, null, null))).isEqualTo("Pinned location");
        assertThat(ChatClient.previewFor(new LocationShared(share, group, user, "org", "in-south",
                ShareType.PIN, null, "  Cafe  "))).isEqualTo("Pinned location · Cafe");
    }

    @Test
    void shareAndPinPublishLocationSharedEventAndListenerSwallowsChatErrors() {
        UUID group = UUID.randomUUID();
        CurrentUser user = new CurrentUser(UUID.randomUUID(), "USER", "in-south", "org-a");
        Instant now = Instant.parse("2026-12-26T04:00:00Z");

        LocationShareRepository shares = mock(LocationShareRepository.class);
        PinRepository pins = mock(PinRepository.class);
        GroupClient groups = mock(GroupClient.class);
        LocationRuleService rules = mock(LocationRuleService.class);
        SessionCache cache = mock(SessionCache.class);
        ApplicationEventPublisher events = mock(ApplicationEventPublisher.class);
        when(groups.isMember(group, user.userId())).thenReturn(true);
        when(shares.save(org.mockito.ArgumentMatchers.any(LocationShareEntity.class)))
                .thenAnswer(inv -> inv.getArgument(0));

        ShareService service = new ShareService(shares, pins, groups, rules, cache,
                Clock.fixed(now, ZoneOffset.UTC), events);
        service.start(user, group, 15);
        service.pin(user, group, 12.9716, 77.5946, "Meetup");

        ArgumentCaptor<Object> captor = ArgumentCaptor.forClass(Object.class);
        verify(events, org.mockito.Mockito.times(2)).publishEvent(captor.capture());
        var published = captor.getAllValues();
        LocationShared live = (LocationShared) published.get(0);
        LocationShared pin = (LocationShared) published.get(1);
        assertThat(live.type()).isEqualTo(ShareType.LIVE);
        assertThat(live.durationMinutes()).isEqualTo(15);
        assertThat(live.toString()).doesNotContain("12.9716");
        assertThat(pin.type()).isEqualTo(ShareType.PIN);
        assertThat(pin.label()).isEqualTo("Meetup");
        assertThat(pin.toString()).doesNotContain("Meetup");

        ChatClient chat = mock(ChatClient.class);
        doThrow(new RuntimeException("chat down")).when(chat).postLocationCard(live);
        LocationChatCardListener listener = new LocationChatCardListener(chat);
        listener.onLocationShared(live);
        verify(chat).postLocationCard(live);
    }
}

