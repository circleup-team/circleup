package com.circleup.chat.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.circleup.chat.exception.ChatException;
import com.circleup.chat.grpc.client.GroupServiceClient;
import com.circleup.chat.membership.MembershipGuard;
import com.circleup.chat.presence.ChatPrivacyController;
import com.circleup.chat.presence.LastSeenPrivacyStore;
import com.circleup.chat.presence.OnlineUsers;
import com.circleup.chat.presence.OnlineUsers.UserPresence;
import com.circleup.chat.presence.PresenceController;
import com.circleup.common.security.CurrentUser;
import java.time.Clock;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;

class PresenceControllerTest {

    private static final UUID GROUP = UUID.randomUUID();
    private static final CurrentUser ASHA = new CurrentUser(UUID.randomUUID(), "USER", "IN-KL");
    private static final CurrentUser OUTSIDER = new CurrentUser(UUID.randomUUID(), "USER", "IN-KL");

    private final GroupServiceClient groups = mock(GroupServiceClient.class);
    private final StringRedisTemplate redis = mock(StringRedisTemplate.class);

    @Test
    @SuppressWarnings("unchecked")
    void onlyMembersSeeItAndARedisProblemShowsEveryoneOffline() {
        when(groups.memberIds(GROUP)).thenReturn(List.of(ASHA.userId()));
        ValueOperations<String, String> values = mock(ValueOperations.class);
        when(redis.opsForValue()).thenReturn(values);
        when(values.multiGet(anyCollection())).thenThrow(new IllegalStateException("redis is down"));
        PresenceController controller = controller(true);

        assertThat(controller.presence(ASHA, GROUP).members())
                .containsExactly(new UserPresence(ASHA.userId(), false, null, false));
        ChatException refused = catchThrowableOfType(ChatException.class, () -> controller.presence(OUTSIDER, GROUP));
        assertThat(refused.getReason()).isEqualTo(ChatException.Reason.FORBIDDEN);
    }

    @Test
    void withPresenceOffNothingIsRecordedAndTheEndpointIsNotThere() {
        OnlineUsers off = new OnlineUsers(redis, Clock.systemUTC(), Duration.ofSeconds(60), false);
        off.seen(ASHA.userId());
        off.gone(ASHA.userId());
        verifyNoInteractions(redis);
        ChatException refused = catchThrowableOfType(ChatException.class, () -> controller(false).presence(ASHA, GROUP));
        assertThat(refused.getReason()).isEqualTo(ChatException.Reason.NOT_FOUND);
    }

    @Test
    void withLastSeenPrivacyOffItsEndpointsAreNotThere() {
        ChatPrivacyController off = new ChatPrivacyController(mock(LastSeenPrivacyStore.class), false);
        ChatException refused = catchThrowableOfType(ChatException.class, () -> off.get(ASHA));
        assertThat(refused.getReason()).isEqualTo(ChatException.Reason.NOT_FOUND);
    }

    private PresenceController controller(boolean enabled) {
        return new PresenceController(new MembershipGuard(groups),
                new OnlineUsers(redis, Clock.systemUTC(), Duration.ofSeconds(60), enabled), mock(LastSeenPrivacyStore.class));
    }
}
