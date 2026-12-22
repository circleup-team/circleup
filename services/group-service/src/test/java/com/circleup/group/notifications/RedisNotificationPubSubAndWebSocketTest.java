package com.circleup.group.notifications;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.common.security.CurrentUser;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.data.redis.connection.DefaultMessage;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;

class RedisNotificationPubSubAndWebSocketTest {

    private NotificationWebSocketSessionRegistry sessionRegistry;
    private NotificationWebSocketHandler webSocketHandler;
    private RedisNotificationSubscriber subscriber;
    private StringRedisTemplate redisTemplate;
    private RedisNotificationPublisher publisher;

    @BeforeEach
    void setUp() {
        sessionRegistry = new NotificationWebSocketSessionRegistry();
        webSocketHandler = new NotificationWebSocketHandler(sessionRegistry);
        subscriber = new RedisNotificationSubscriber(sessionRegistry);
        redisTemplate = mock(StringRedisTemplate.class);
        publisher = new RedisNotificationPublisher(redisTemplate, "circleup:notifications");
    }

    @AfterEach
    void clearSecurityContext() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void publisherSendsJsonAndSubscriberDeliversToAuthenticatedWebSocketSessions() throws Exception {
        UUID userA = UUID.randomUUID();
        UUID userB = UUID.randomUUID();
        UUID notificationId = UUID.randomUUID();
        Instant createdAt = Instant.parse("2026-12-22T14:30:00Z");

        WebSocketSession sessionA = mockSession("sess-a", userA, true);
        WebSocketSession sessionB = mockSession("sess-b", userB, true);
        webSocketHandler.afterConnectionEstablished(sessionA);
        webSocketHandler.afterConnectionEstablished(sessionB);
        assertThat(sessionRegistry.activeSessionCount(userA)).isEqualTo(1);
        assertThat(sessionRegistry.activeSessionCount(userB)).isEqualTo(1);

        NotificationResponse event = new NotificationResponse(
                notificationId,
                userA,
                null,
                "EVENT_REMINDER",
                "Picnic soon",
                "Starts in 1 hour",
                Map.of("eventId", "evt-1"),
                false,
                createdAt
        );

        doAnswer(inv -> {
            String json = inv.getArgument(1);
            byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
            subscriber.onMessage(
                    new DefaultMessage("circleup:notifications".getBytes(StandardCharsets.UTF_8), bytes),
                    null
            );
            return null;
        }).when(redisTemplate).convertAndSend(eq("circleup:notifications"), any(String.class));

        publisher.publish(event);

        ArgumentCaptor<TextMessage> messageCaptor = ArgumentCaptor.forClass(TextMessage.class);
        verify(sessionA).sendMessage(messageCaptor.capture());
        verify(sessionB, never()).sendMessage(any());
        assertThat(messageCaptor.getValue().getPayload())
                .contains(notificationId.toString())
                .contains("EVENT_REMINDER")
                .contains("Picnic soon");

        webSocketHandler.afterConnectionClosed(sessionA, CloseStatus.NORMAL);
        assertThat(sessionRegistry.activeSessionCount(userA)).isZero();
    }

    @Test
    void publisherDegradesGracefullyWhenRedisThrowsAndSubscriberIgnoresInvalidPayloads() {
        NotificationResponse event = new NotificationResponse(
                UUID.randomUUID(),
                UUID.randomUUID(),
                null,
                "CALL_STARTED",
                "Call",
                "Ring",
                Map.of(),
                false,
                Instant.now()
        );
        org.mockito.Mockito.doThrow(new QueryTimeoutException("timeout"))
                .when(redisTemplate)
                .convertAndSend(eq("circleup:notifications"), any(String.class));

        publisher.publish(event);
        subscriber.onMessage(new DefaultMessage(new byte[0], "not-json".getBytes(StandardCharsets.UTF_8)), null);
    }

    @Test
    void handshakeInterceptorAndHandlerEnforceAuthenticatedCurrentUser() throws Exception {
        NotificationWebSocketConfig.AuthenticatedUserHandshakeInterceptor interceptor =
                new NotificationWebSocketConfig.AuthenticatedUserHandshakeInterceptor();
        ServerHttpRequest request = mock(ServerHttpRequest.class);
        ServerHttpResponse response = mock(ServerHttpResponse.class);
        Map<String, Object> attrs = new HashMap<>();

        assertThat(interceptor.beforeHandshake(request, response, webSocketHandler, attrs)).isFalse();

        UUID userId = UUID.randomUUID();
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(
                new CurrentUser(userId, "USER", "US", null),
                null,
                List.of(new SimpleGrantedAuthority("ROLE_USER"))
        ));
        assertThat(interceptor.beforeHandshake(request, response, webSocketHandler, attrs)).isTrue();
        assertThat(attrs.get(NotificationWebSocketSessionRegistry.USER_ID_ATTRIBUTE)).isEqualTo(userId);

        WebSocketSession unauthSession = mock(WebSocketSession.class);
        when(unauthSession.getAttributes()).thenReturn(new ConcurrentHashMap<>());
        when(unauthSession.getPrincipal()).thenReturn(null);
        webSocketHandler.afterConnectionEstablished(unauthSession);
        verify(unauthSession).close(any(CloseStatus.class));
    }

    private static WebSocketSession mockSession(String id, UUID userId, boolean open) {
        WebSocketSession session = mock(WebSocketSession.class);
        Map<String, Object> attrs = new ConcurrentHashMap<>();
        attrs.put(NotificationWebSocketSessionRegistry.USER_ID_ATTRIBUTE, userId);
        when(session.getId()).thenReturn(id);
        when(session.getAttributes()).thenReturn(attrs);
        when(session.isOpen()).thenReturn(open);
        return session;
    }
}
