package com.circleup.chat.live;

import com.circleup.chat.exception.ChatException;
import com.circleup.chat.live.ChatSessionRegistry.Connection;
import com.circleup.chat.membership.MembershipGuard;
import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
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
 * only), {@code UNSUBSCRIBE} when it stops, and {@code PING} now and then to keep the connection
 * open through the gateway. The server answers {@code SUBSCRIBED}, {@code UNSUBSCRIBED},
 * {@code PONG} or {@code ERROR} (with {@code message}), and sends a {@link ChatEvent}
 * ({@code MESSAGE} or {@code DELETED}) for each change in a followed chat.
 */
@Component
public class ChatWebSocketHandler extends TextWebSocketHandler {

    public static final String USER_ID_ATTRIBUTE = "circleup.chat.userId";

    private final ChatSessionRegistry sessions;
    private final ChatPresence presence;
    private final MembershipGuard membership;
    private final ObjectMapper json;

    public ChatWebSocketHandler(
            ChatSessionRegistry sessions,
            ChatPresence presence,
            MembershipGuard membership,
            ObjectMapper json
    ) {
        this.sessions = sessions;
        this.presence = presence;
        this.membership = membership;
        this.json = json;
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession session) throws IOException {
        if (!(session.getAttributes().get(USER_ID_ATTRIBUTE) instanceof UUID userId)) {
            session.close(CloseStatus.POLICY_VIOLATION.withReason("Sign in first"));
            return;
        }
        sessions.open(session, userId);
    }

    @Override
    protected void handleTextMessage(WebSocketSession session, TextMessage message) {
        Connection connection = sessions.get(session);
        if (connection == null) {
            return;
        }
        String type;
        UUID groupId;
        try {
            JsonNode frame = json.readTree(message.getPayload());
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

    private void closed(WebSocketSession session) {
        Connection connection = sessions.get(session);
        for (UUID groupId : sessions.close(session)) {
            presence.leave(groupId, connection.userId(), connection.connectionId());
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
