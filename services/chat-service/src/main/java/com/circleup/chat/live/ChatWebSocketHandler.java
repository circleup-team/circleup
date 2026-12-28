package com.circleup.chat.live;

import com.circleup.chat.exception.ChatException;
import com.circleup.chat.live.ChatSessionRegistry.Connection;
import com.circleup.chat.membership.MembershipGuard;
import com.circleup.chat.presence.OnlineUsers;
import java.io.IOException;
import java.time.Clock;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.TextWebSocketHandler;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * {@code /ws/chat}: a signed-in member follows the chats of their groups and gets new and deleted
 * messages as they happen.
 *
 * <p>The app sends {@code {"type":"SUBSCRIBE","groupId":"..."}} for each chat it shows (members
 * only), {@code UNSUBSCRIBE} when it stops, {@code TYPING} every few seconds while the member
 * writes in a chat they follow (not answered or stored; FEATURE_TYPING_INDICATOR), and {@code PING} now and then to keep the connection
 * open through the gateway. The server answers {@code SUBSCRIBED}, {@code UNSUBSCRIBED},
 * {@code PONG} or {@code ERROR} (with {@code message}), and sends a {@link ChatEvent}
 * for each change in a followed chat. A user counts as online while they have a connection, whether
 * or not it follows a chat.
 */
@Component
public class ChatWebSocketHandler extends TextWebSocketHandler {

    public static final String USER_ID_ATTRIBUTE = "circleup.chat.userId";

    /** TYPING frames of one connection closer together than this are dropped. */
    static final long TYPING_GAP_MILLIS = 1000;

    private final ChatSessionRegistry sessions;
    private final ChatPresence presence;
    private final MembershipGuard membership;
    private final ObjectMapper json;
    private final ChatEventPublisher events;
    private final Clock clock;
    private final OnlineUsers onlineUsers;
    private final boolean typingIndicator;

    public ChatWebSocketHandler(
            ChatSessionRegistry sessions,
            ChatPresence presence,
            MembershipGuard membership,
            ObjectMapper json,
            ChatEventPublisher events,
            Clock clock,
            OnlineUsers onlineUsers,
            @Value("${FEATURE_TYPING_INDICATOR:true}") boolean typingIndicator
    ) {
        this.sessions = sessions;
        this.presence = presence;
        this.membership = membership;
        this.json = json;
        this.events = events;
        this.clock = clock;
        this.onlineUsers = onlineUsers;
        this.typingIndicator = typingIndicator;
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession session) throws IOException {
        if (!(session.getAttributes().get(USER_ID_ATTRIBUTE) instanceof UUID userId)) {
            session.close(CloseStatus.POLICY_VIOLATION.withReason("Sign in first"));
            return;
        }
        sessions.open(session, userId);
        onlineUsers.seen(userId);
    }

    @Override
    protected void handleTextMessage(WebSocketSession session, TextMessage message) {
        Connection connection = sessions.get(session);
        if (connection == null) {
            return;
        }
        JsonNode frame;
        String type;
        UUID groupId;
        try {
            frame = json.readTree(message.getPayload());
            type = frame.path("type").asString("");
            String rawGroupId = frame.path("groupId").asString("");
            groupId = rawGroupId.isBlank() ? null : UUID.fromString(rawGroupId);
        } catch (JacksonException | IllegalArgumentException ex) {
            sessions.send(connection, error(null, "Send JSON such as {\"type\":\"SUBSCRIBE\",\"groupId\":\"...\"}"));
            return;
        }
        switch (type) {
            case "SUBSCRIBE" -> subscribe(connection, groupId);
            case "UNSUBSCRIBE" -> unsubscribe(connection, groupId);
            case "WATCH" -> watch(connection, groupId, frame);
            case "UNWATCH" -> unwatch(connection, groupId, frame);
            case "TYPING" -> typing(connection, groupId, frame);
            case "STOP_TYPING" -> stopTyping(connection, groupId);
            case "PING" -> sessions.send(connection, Map.of("type", "PONG"));
            default -> sessions.send(connection, error(groupId, "Unknown type: " + type));
        }
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus status) {
        closed(session);
    }

    @Override
    public void handleTransportError(WebSocketSession session, Throwable exception) throws IOException {
        closed(session);
        if (session.isOpen()) {
            session.close(CloseStatus.SERVER_ERROR);
        }
    }

    private void subscribe(Connection connection, UUID groupId) {
        if (groupId == null) {
            sessions.send(connection, error(null, "groupId is required"));
            return;
        }
        try {
            membership.requireMember(groupId, connection.userId());
        } catch (ChatException ex) {
            sessions.send(connection, error(groupId, ex.getMessage()));
            return;
        }
        if (!sessions.subscribe(connection, groupId)) {
            sessions.send(connection, error(groupId,
                    "Follow at most " + ChatSessionRegistry.MAX_GROUPS_PER_CONNECTION + " chats at once"));
            return;
        }
        presence.join(groupId, connection.userId(), connection.connectionId());
        sessions.send(connection, Map.of("type", "SUBSCRIBED", "groupId", groupId));
    }

    private void unsubscribe(Connection connection, UUID groupId) {
        if (groupId == null) {
            sessions.send(connection, error(null, "groupId is required"));
            return;
        }
        sessions.unsubscribe(connection, groupId);
        presence.leave(groupId, connection.userId(), connection.connectionId());
        sessions.send(connection, Map.of("type", "UNSUBSCRIBED", "groupId", groupId));
    }

    /** Only for a chat this connection follows, so membership was checked when it subscribed. */
    private void typing(Connection connection, UUID groupId, JsonNode frame) {
        if (!typingIndicator || groupId == null || !connection.follows(groupId)
                || membership.isSendRestricted(groupId, connection.userId())) {
            return;
        }
        String activity = frame.path("activity").asString("typing");
        boolean active = !frame.has("active") || frame.path("active").asBoolean(true);
        if (connection.mayType(clock.millis(), TYPING_GAP_MILLIS, activity, active)) {
            events.publish(ChatEvent.typing(groupId, connection.userId(), activity, active ? null : Boolean.FALSE));
        }
    }

    private void stopTyping(Connection connection, UUID groupId) {
        if (!typingIndicator || groupId == null || !connection.follows(groupId)
                || membership.isSendRestricted(groupId, connection.userId())) {
            return;
        }
        if (connection.mayType(clock.millis(), TYPING_GAP_MILLIS, "typing", false)) {
            events.publish(ChatEvent.typing(groupId, connection.userId(), null, Boolean.FALSE));
        }
    }

    private void watch(Connection connection, UUID singleGroupId, JsonNode frame) {
        java.util.List<UUID> targets = extractGroupIds(singleGroupId, frame);
        if (targets.isEmpty()) {
            sessions.send(connection, error(null, "groupId or groupIds is required"));
            return;
        }
        for (UUID groupId : targets) {
            try {
                membership.requireMember(groupId, connection.userId());
            } catch (ChatException ex) {
                sessions.send(connection, error(groupId, ex.getMessage()));
                continue;
            }
            if (!sessions.watch(connection, groupId)) {
                sessions.send(connection, error(groupId,
                        "Watch at most " + ChatSessionRegistry.MAX_WATCHED_GROUPS_PER_CONNECTION + " chats at once"));
                break;
            }
        }
    }

    private void unwatch(Connection connection, UUID singleGroupId, JsonNode frame) {
        java.util.List<UUID> targets = extractGroupIds(singleGroupId, frame);
        for (UUID groupId : targets) {
            sessions.unwatch(connection, groupId);
        }
    }

    private static java.util.List<UUID> extractGroupIds(UUID singleGroupId, JsonNode frame) {
        java.util.List<UUID> result = new java.util.ArrayList<>();
        if (singleGroupId != null) {
            result.add(singleGroupId);
        }
        JsonNode groupIdsNode = frame.path("groupIds");
        if (groupIdsNode.isArray()) {
            for (JsonNode item : groupIdsNode) {
                String raw = item.asString("");
                if (!raw.isBlank()) {
                    try {
                        result.add(UUID.fromString(raw));
                    } catch (IllegalArgumentException ignored) {
                        // Skip malformed IDs inside batch arrays cleanly.
                    }
                }
            }
        }
        return result;
    }

    private void closed(WebSocketSession session) {
        Connection connection = sessions.get(session);
        for (UUID groupId : sessions.close(session)) {
            presence.leave(groupId, connection.userId(), connection.connectionId());
        }
        if (connection != null && !sessions.isConnected(connection.userId())) {
            onlineUsers.gone(connection.userId());
        }
    }

    static Map<String, Object> error(UUID groupId, String message) {
        Map<String, Object> frame = new LinkedHashMap<>();
        frame.put("type", "ERROR");
        if (groupId != null) {
            frame.put("groupId", groupId);
        }
        frame.put("message", message);
        return frame;
    }
}
