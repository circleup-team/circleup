package com.circleup.chat.live;

import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.ConcurrentWebSocketSessionDecorator;
import tools.jackson.databind.ObjectMapper;

/**
 * The {@code /ws/chat} connections on this instance and the groups each one follows.
 */
@Component
public class ChatSessionRegistry {

    /** A connection may follow this many groups at once. */
    public static final int MAX_GROUPS_PER_CONNECTION = 20;

    private static final Logger log = LoggerFactory.getLogger(ChatSessionRegistry.class);
    /** A client that does not read for this long, or falls this far behind, is disconnected. */
    private static final int SEND_TIME_LIMIT_MS = 10_000;
    private static final int BUFFER_SIZE_LIMIT = 512 * 1024;

    private final ObjectMapper json;
    private final Map<String, Connection> connections = new ConcurrentHashMap<>();
    private final Map<UUID, Set<Connection>> byGroup = new ConcurrentHashMap<>();

    public ChatSessionRegistry(ObjectMapper json) {
        this.json = json;
    }

    public Connection open(WebSocketSession session, UUID userId) {
        Connection connection = new Connection(
                new ConcurrentWebSocketSessionDecorator(session, SEND_TIME_LIMIT_MS, BUFFER_SIZE_LIMIT),
                userId,
                UUID.randomUUID().toString());
        connections.put(session.getId(), connection);
        return connection;
    }

    /** Null once the connection is closed. */
    public Connection get(WebSocketSession session) {
        return connections.get(session.getId());
    }

    /** Forgets the connection. @return the groups it followed */
    public Set<UUID> close(WebSocketSession session) {
        Connection connection = connections.remove(session.getId());
        if (connection == null) {
            return Set.of();
        }
        Set<UUID> groups = Set.copyOf(connection.groups);
        groups.forEach(groupId -> removeFromGroup(groupId, connection));
        connection.groups.clear();
        return groups;
    }

    /**
     * @return false if the connection already follows {@link #MAX_GROUPS_PER_CONNECTION} other groups
     */
    public boolean subscribe(Connection connection, UUID groupId) {
        if (!connection.groups.contains(groupId) && connection.groups.size() >= MAX_GROUPS_PER_CONNECTION) {
            return false;
        }
        connection.groups.add(groupId);
        byGroup.computeIfAbsent(groupId, ignored -> ConcurrentHashMap.newKeySet()).add(connection);
        return true;
    }

    public void unsubscribe(Connection connection, UUID groupId) {
        connection.groups.remove(groupId);
        removeFromGroup(groupId, connection);
    }

    /**
     * Sends the event to every connection on this instance that follows its group. The member who is
     * typing does not hear about it.
     */
    public void deliver(ChatEvent event) {
        Set<Connection> followers = byGroup.get(event.groupId());
        if (followers == null || followers.isEmpty()) {
            return;
        }
        String payload = json.writeValueAsString(event);
        boolean typing = ChatEvent.TYPING.equals(event.type());
        for (Connection connection : List.copyOf(followers)) {
            if (typing && connection.userId.equals(event.userId())) {
                continue;
            }
            sendText(connection, payload);
        }
    }

    /** Sends one frame, as JSON, to one connection. */
    public void send(Connection connection, Object frame) {
        sendText(connection, json.writeValueAsString(frame));
    }

    public List<Connection> connections() {
        return List.copyOf(connections.values());
    }

    /** Whether the user has any connection on this instance. */
    public boolean isConnected(UUID userId) {
        return connections.values().stream().anyMatch(connection -> connection.userId.equals(userId));
    }

    private void sendText(Connection connection, String payload) {
        WebSocketSession session = connection.session;
        if (!session.isOpen()) {
            return;
        }
        try {
            session.sendMessage(new TextMessage(payload));
        } catch (IOException | RuntimeException ex) {
            log.debug("Could not send to chat connection {}; closing it", session.getId(), ex);
            try {
                session.close(CloseStatus.SESSION_NOT_RELIABLE);
            } catch (IOException ignored) {
                // Already gone.
            }
        }
    }

    private void removeFromGroup(UUID groupId, Connection connection) {
        byGroup.computeIfPresent(groupId, (ignored, set) -> {
            set.remove(connection);
            return set.isEmpty() ? null : set;
        });
    }

    /**
     * One open {@code /ws/chat} connection.
     *
     * @see #open(WebSocketSession, UUID)
     */
    public static final class Connection {

        private final WebSocketSession session;
        private final UUID userId;
        private final String connectionId;
        private final Set<UUID> groups = ConcurrentHashMap.newKeySet();
        private final AtomicLong lastTypingAt = new AtomicLong();

        Connection(WebSocketSession session, UUID userId, String connectionId) {
            this.session = session;
            this.userId = userId;
            this.connectionId = connectionId;
        }

        public UUID userId() {
            return userId;
        }

        /** Unique across instances; tells two tabs of one user apart in {@link ChatPresence}. */
        public String connectionId() {
            return connectionId;
        }

        public Set<UUID> groups() {
            return Set.copyOf(groups);
        }

        public boolean follows(UUID groupId) {
            return groups.contains(groupId);
        }

        /** @return false if this connection already said it was typing within {@code gapMillis} */
        boolean mayType(long nowMillis, long gapMillis) {
            long last = lastTypingAt.get();
            return nowMillis - last >= gapMillis && lastTypingAt.compareAndSet(last, nowMillis);
        }

        public boolean isOpen() {
            return session.isOpen();
        }
    }
}
