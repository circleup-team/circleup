package com.circleup.chat.live;

import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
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

    /** A connection may follow this many open chats at once. */
    public static final int MAX_GROUPS_PER_CONNECTION = 20;
    /** A connection may watch this many chats for sidebar typing and preview events. */
    public static final int MAX_WATCHED_GROUPS_PER_CONNECTION = 50;

    private static final Logger log = LoggerFactory.getLogger(ChatSessionRegistry.class);
    /** A client that does not read for this long, or falls this far behind, is disconnected. */
    private static final int SEND_TIME_LIMIT_MS = 10_000;
    private static final int BUFFER_SIZE_LIMIT = 512 * 1024;

    private final ObjectMapper json;
    private final Map<String, Connection> connections = new ConcurrentHashMap<>();
    private final Map<UUID, Set<Connection>> byGroup = new ConcurrentHashMap<>();
    private final Map<UUID, Set<Connection>> watchedByGroup = new ConcurrentHashMap<>();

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
        groups.forEach(groupId -> removeFromGroup(byGroup, groupId, connection));
        connection.groups.clear();
        Set<UUID> watched = Set.copyOf(connection.watchedGroups);
        watched.forEach(groupId -> removeFromGroup(watchedByGroup, groupId, connection));
        connection.watchedGroups.clear();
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
        removeFromGroup(byGroup, groupId, connection);
    }

    /**
     * Watches a chat for sidebar live typing/preview events without opening it or affecting
     * notification presence.
     */
    public boolean watch(Connection connection, UUID groupId) {
        if (!connection.watchedGroups.contains(groupId)
                && connection.watchedGroups.size() >= MAX_WATCHED_GROUPS_PER_CONNECTION) {
            return false;
        }
        connection.watchedGroups.add(groupId);
        watchedByGroup.computeIfAbsent(groupId, ignored -> ConcurrentHashMap.newKeySet()).add(connection);
        return true;
    }

    public void unwatch(Connection connection, UUID groupId) {
        connection.watchedGroups.remove(groupId);
        removeFromGroup(watchedByGroup, groupId, connection);
    }

    /**
     * Sends the event to every connection on this instance that follows its group, plus watchers
     * for lightweight sidebar events ({@code TYPING}, {@code MESSAGE}, {@code DELETED}). The member
     * who is typing does not hear their own typing event.
     */
    public void deliver(ChatEvent event) {
        Set<Connection> followers = byGroup.get(event.groupId());
        Set<Connection> watchers = isSidebarEvent(event) ? watchedByGroup.get(event.groupId()) : null;
        if ((followers == null || followers.isEmpty()) && (watchers == null || watchers.isEmpty())) {
            return;
        }
        String payload = json.writeValueAsString(event);
        boolean typing = ChatEvent.TYPING.equals(event.type());
        boolean senderOnly = ChatEvent.QUEUE_UPDATED.equals(event.type())
                || ChatEvent.VIEW_ONCE_OPENED.equals(event.type());
        Set<Connection> followerSnapshot = followers == null ? Set.of() : Set.copyOf(followers);
        for (Connection connection : followerSnapshot) {
            if (typing && connection.userId.equals(event.userId())) {
                continue;
            }
            if (senderOnly && !connection.userId.equals(event.userId())) {
                continue;
            }
            sendText(connection, payload);
        }
        if (watchers != null) {
            for (Connection connection : List.copyOf(watchers)) {
                if (followerSnapshot.contains(connection)) {
                    continue;
                }
                if (typing && connection.userId.equals(event.userId())) {
                    continue;
                }
                sendText(connection, payload);
            }
        }
    }

    private static boolean isSidebarEvent(ChatEvent event) {
        return ChatEvent.TYPING.equals(event.type())
                || ChatEvent.MESSAGE.equals(event.type())
                || ChatEvent.DELETED.equals(event.type());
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

    private void removeFromGroup(Map<UUID, Set<Connection>> registry, UUID groupId, Connection connection) {
        registry.computeIfPresent(groupId, (ignored, set) -> {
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
        private final Set<UUID> watchedGroups = ConcurrentHashMap.newKeySet();
        private final Object typingLock = new Object();
        private long lastTypingAt = 0L;
        private String lastTypingActivity = null;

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

        public Set<UUID> watchedGroups() {
            return Set.copyOf(watchedGroups);
        }

        public boolean follows(UUID groupId) {
            return groups.contains(groupId);
        }

        /** @return false if this connection already said the same activity within {@code gapMillis} */
        boolean mayType(long nowMillis, long gapMillis) {
            return mayType(nowMillis, gapMillis, "typing", true);
        }

        /**
         * Allows stop frames ({@code active == false}) and activity transitions immediately, while
         * throttling repeated active keepalives within {@code gapMillis}.
         */
        boolean mayType(long nowMillis, long gapMillis, String activity, boolean active) {
            String normalized = "recording".equalsIgnoreCase(activity) ? "recording" : "typing";
            synchronized (typingLock) {
                if (!active) {
                    boolean wasActive = lastTypingActivity != null || lastTypingAt > 0L;
                    lastTypingAt = 0L;
                    lastTypingActivity = null;
                    return wasActive;
                }
                if (!normalized.equals(lastTypingActivity) || nowMillis - lastTypingAt >= gapMillis) {
                    lastTypingAt = nowMillis;
                    lastTypingActivity = normalized;
                    return true;
                }
                return false;
            }
        }

        public boolean isOpen() {
            return session.isOpen();
        }
    }
}
