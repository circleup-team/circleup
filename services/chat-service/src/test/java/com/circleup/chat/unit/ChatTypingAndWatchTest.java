package com.circleup.chat.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.chat.exception.ChatException;
import com.circleup.chat.live.ChatEvent;
import com.circleup.chat.live.ChatEventPublisher;
import com.circleup.chat.live.ChatPresence;
import com.circleup.chat.live.ChatSessionRegistry;
import com.circleup.chat.live.ChatWebSocketHandler;
import com.circleup.chat.membership.MembershipGuard;
import com.circleup.chat.messages.MessageDto;
import com.circleup.chat.messages.MessageType;
import com.circleup.chat.presence.OnlineUsers;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import tools.jackson.databind.json.JsonMapper;

class ChatTypingAndWatchTest {

    private static final UUID ASHA = UUID.randomUUID();
    private static final UUID RAVI = UUID.randomUUID();
    private static final UUID OUTSIDER = UUID.randomUUID();
    private static final UUID GROUP_1 = UUID.randomUUID();
    private static final UUID GROUP_2 = UUID.randomUUID();

    private final JsonMapper json = JsonMapper.builder().build();

    @Test
    void stopTypingAndRecordingTransitionBypassKeepaliveGap() throws Exception {
        ChatSessionRegistry registry = new ChatSessionRegistry(json);
        ChatPresence presence = mock(ChatPresence.class);
        MembershipGuard membership = mock(MembershipGuard.class);
        ChatEventPublisher publisher = mock(ChatEventPublisher.class);
        OnlineUsers onlineUsers = mock(OnlineUsers.class);
        MutableClock clock = new MutableClock(Instant.parse("2026-12-28T10:00:00Z"));

        TestChatHandler handler = new TestChatHandler(registry, presence, membership, json, publisher, clock, onlineUsers);
        WebSocketSession raviSession = openSession(handler, RAVI);

        handler.receive(raviSession, "{\"type\":\"SUBSCRIBE\",\"groupId\":\"" + GROUP_1 + "\"}");
        handler.receive(raviSession, "{\"type\":\"TYPING\",\"groupId\":\"" + GROUP_1 + "\"}");
        // Duplicate active typing within 1s is throttled.
        clock.advanceMillis(200);
        handler.receive(raviSession, "{\"type\":\"TYPING\",\"groupId\":\"" + GROUP_1 + "\"}");
        // Transitioning to recording passes immediately without waiting 1s.
        clock.advanceMillis(100);
        handler.receive(raviSession, "{\"type\":\"TYPING\",\"groupId\":\"" + GROUP_1 + "\",\"activity\":\"recording\"}");
        // Stopping typing/recording passes immediately and resets throttle.
        clock.advanceMillis(100);
        handler.receive(raviSession, "{\"type\":\"TYPING\",\"groupId\":\"" + GROUP_1 + "\",\"active\":false}");
        // Redundant stop when idle is ignored.
        handler.receive(raviSession, "{\"type\":\"STOP_TYPING\",\"groupId\":\"" + GROUP_1 + "\"}");
        // Starting typing again right after stopping succeeds immediately.
        clock.advanceMillis(50);
        handler.receive(raviSession, "{\"type\":\"TYPING\",\"groupId\":\"" + GROUP_1 + "\"}");

        ArgumentCaptor<ChatEvent> events = ArgumentCaptor.forClass(ChatEvent.class);
        verify(publisher, org.mockito.Mockito.times(4)).publish(events.capture());
        List<ChatEvent> captured = events.getAllValues();
        assertThat(captured.get(0).activity()).isNull();
        assertThat(captured.get(0).active()).isNull();
        assertThat(captured.get(1).activity()).isEqualTo("recording");
        assertThat(captured.get(1).active()).isNull();
        assertThat(captured.get(2).active()).isFalse();
        assertThat(captured.get(3).activity()).isNull();
        assertThat(captured.get(3).active()).isNull();
    }

    @Test
    void watchDeliversSidebarEventsWithoutAffectingPresenceOrNonMembers() throws Exception {
        ChatSessionRegistry registry = new ChatSessionRegistry(json);
        ChatPresence presence = mock(ChatPresence.class);
        MembershipGuard membership = mock(MembershipGuard.class);
        ChatEventPublisher publisher = mock(ChatEventPublisher.class);
        OnlineUsers onlineUsers = mock(OnlineUsers.class);
        MutableClock clock = new MutableClock(Instant.parse("2026-12-28T10:00:00Z"));

        org.mockito.Mockito.doThrow(new ChatException(ChatException.Reason.FORBIDDEN, "Not a member"))
                .when(membership).requireMember(GROUP_2, OUTSIDER);

        TestChatHandler handler = new TestChatHandler(registry, presence, membership, json, publisher, clock, onlineUsers);
        List<String> ashaFrames = new ArrayList<>();
        WebSocketSession ashaSession = openSession(handler, ASHA, ashaFrames);
        List<String> outsiderFrames = new ArrayList<>();
        WebSocketSession outsiderSession = openSession(handler, OUTSIDER, outsiderFrames);

        handler.receive(ashaSession, "{\"type\":\"SUBSCRIBE\",\"groupId\":\"" + GROUP_1 + "\"}");
        verify(presence).join(any(), any(), any());
        handler.receive(ashaSession,
                "{\"type\":\"WATCH\",\"groupIds\":[\"" + GROUP_1 + "\",\"" + GROUP_2 + "\"]}");
        handler.receive(outsiderSession, "{\"type\":\"WATCH\",\"groupId\":\"" + GROUP_2 + "\"}");

        // Watching must NOT join ChatPresence for GROUP_2 (keeps background notifications working).
        verify(presence, never()).join(org.mockito.ArgumentMatchers.eq(GROUP_2), any(), any());
        assertThat(outsiderFrames).singleElement().asString().contains("ERROR");

        // Deliver a TYPING event for GROUP_1 (subscribed AND watched -> delivered once) and GROUP_2 (watched only).
        int countBefore = ashaFrames.size();
        registry.deliver(ChatEvent.typing(GROUP_1, RAVI, "recording", null));
        registry.deliver(ChatEvent.typing(GROUP_2, RAVI, null, null));
        registry.deliver(ChatEvent.typing(GROUP_2, ASHA, null, null)); // own typing skipped
        registry.deliver(ChatEvent.read(GROUP_2, RAVI, Instant.now())); // non-sidebar event skipped for watchers
        MessageDto msg = new MessageDto(
                UUID.randomUUID(), GROUP_2, RAVI, MessageType.TEXT, "hi", Instant.now(), false
        );
        registry.deliver(ChatEvent.message(msg));

        List<String> delivered = ashaFrames.subList(countBefore, ashaFrames.size());
        assertThat(delivered).hasSize(3);
        assertThat(delivered.get(0)).contains("\"activity\":\"recording\"");
        assertThat(delivered.get(1)).contains(GROUP_2.toString());
        assertThat(delivered.get(2)).contains("\"type\":\"MESSAGE\"");

        registry.close(ashaSession);
        verify(onlineUsers, never()).gone(any()); // closed removed via close()
    }

    private WebSocketSession openSession(TestChatHandler handler, UUID userId) throws Exception {
        return openSession(handler, userId, new ArrayList<>());
    }

    private WebSocketSession openSession(TestChatHandler handler, UUID userId, List<String> sentFrames)
            throws Exception {
        WebSocketSession session = mock(WebSocketSession.class);
        when(session.getId()).thenReturn(UUID.randomUUID().toString());
        when(session.isOpen()).thenReturn(true);
        when(session.getAttributes()).thenReturn(Map.of(ChatWebSocketHandler.USER_ID_ATTRIBUTE, userId));
        doAnswer(inv -> {
            sentFrames.add(inv.getArgument(0, TextMessage.class).getPayload());
            return null;
        }).when(session).sendMessage(any(TextMessage.class));
        handler.afterConnectionEstablished(session);
        return session;
    }

    private static final class TestChatHandler extends ChatWebSocketHandler {
        TestChatHandler(
                ChatSessionRegistry sessions,
                ChatPresence presence,
                MembershipGuard membership,
                JsonMapper json,
                ChatEventPublisher events,
                MutableClock clock,
                OnlineUsers onlineUsers
        ) {
            super(sessions, presence, membership, json, events, clock, onlineUsers, true);
        }

        void receive(WebSocketSession session, String payload) {
            handleTextMessage(session, new TextMessage(payload));
        }
    }

    private static final class MutableClock extends java.time.Clock {
        private Instant current;

        MutableClock(Instant initial) {
            this.current = initial;
        }

        void advanceMillis(long millis) {
            current = current.plusMillis(millis);
        }

        @Override
        public java.time.ZoneId getZone() {
            return java.time.ZoneOffset.UTC;
        }

        @Override
        public java.time.Clock withZone(java.time.ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return current;
        }
    }
}
