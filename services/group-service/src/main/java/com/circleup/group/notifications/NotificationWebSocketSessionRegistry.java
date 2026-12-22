package com.circleup.group.notifications;

import java.io.IOException;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

/**
 * Thread-safe registry tracking active WebSocket notification sessions per user and dispatching
 * JSON notification payloads.
 */
@Component
public class NotificationWebSocketSessionRegistry {

    public static final String USER_ID_ATTRIBUTE = "circleup.userId";
    private static final Logger log = LoggerFactory.getLogger(NotificationWebSocketSessionRegistry.class);

    private final ConcurrentHashMap<UUID, Set<WebSocketSession>> sessionsByUserId = new ConcurrentHashMap<>();
    private final ObjectMapper objectMapper;

    @Autowired
    public NotificationWebSocketSessionRegistry() {
        this(JsonMapper.builder().build());
    }

    NotificationWebSocketSessionRegistry(ObjectMapper objectMapper) {
        this.objectMapper = Objects.requireNonNull(objectMapper, "objectMapper must not be null");
    }

    public void register(UUID userId, WebSocketSession session) {
        Objects.requireNonNull(userId, "userId must not be null");
        Objects.requireNonNull(session, "session must not be null");
        session.getAttributes().put(USER_ID_ATTRIBUTE, userId);
        sessionsByUserId.computeIfAbsent(userId, ignored -> ConcurrentHashMap.newKeySet()).add(session);
    }

    public void unregister(WebSocketSession session) {
        if (session == null) {
            return;
        }
        Object rawUserId = session.getAttributes().get(USER_ID_ATTRIBUTE);
        if (rawUserId instanceof UUID userId) {
            removeFromUserSet(userId, session);
            return;
        }
        for (UUID userId : sessionsByUserId.keySet()) {
            removeFromUserSet(userId, session);
        }
    }

    public int sendToUser(UUID userId, NotificationResponse notification) {
        Objects.requireNonNull(userId, "userId must not be null");
        Objects.requireNonNull(notification, "notification must not be null");

        Set<WebSocketSession> sessions = sessionsByUserId.get(userId);
        if (sessions == null || sessions.isEmpty()) {
            return 0;
        }

        final String payload;
        try {
            payload = objectMapper.writeValueAsString(notification);
        } catch (JacksonException ex) {
            log.warn("Failed to serialize WebSocket notification id={} for userId={}", notification.id(), userId, ex);
            return 0;
        }

        TextMessage textMessage = new TextMessage(payload);
        int delivered = 0;
        for (WebSocketSession session : Set.copyOf(sessions)) {
            if (!session.isOpen()) {
                removeFromUserSet(userId, session);
                continue;
            }
            try {
                synchronized (session) {
                    if (session.isOpen()) {
                        session.sendMessage(textMessage);
                        delivered++;
                    }
                }
            } catch (IOException | IllegalStateException ex) {
                log.debug("Failed sending WebSocket notification to session={}; removing session", session.getId(), ex);
                removeFromUserSet(userId, session);
            }
        }
        return delivered;
    }

    public int activeSessionCount(UUID userId) {
        Objects.requireNonNull(userId, "userId must not be null");
        Set<WebSocketSession> sessions = sessionsByUserId.get(userId);
        return sessions == null ? 0 : sessions.size();
    }

    private void removeFromUserSet(UUID userId, WebSocketSession session) {
        sessionsByUserId.computeIfPresent(userId, (ignored, set) -> {
            set.remove(session);
            return set.isEmpty() ? null : set;
        });
    }
}
