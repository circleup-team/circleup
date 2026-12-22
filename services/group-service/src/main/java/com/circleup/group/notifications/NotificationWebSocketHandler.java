package com.circleup.group.notifications;

import com.circleup.common.security.CurrentUser;
import java.io.IOException;
import java.security.Principal;
import java.util.Objects;
import java.util.UUID;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.TextWebSocketHandler;

/**
 * WebSocket handler managing authenticated notification subscriptions for {@code /ws/notifications}.
 */
@Component
public class NotificationWebSocketHandler extends TextWebSocketHandler {

    private final NotificationWebSocketSessionRegistry sessionRegistry;

    public NotificationWebSocketHandler(NotificationWebSocketSessionRegistry sessionRegistry) {
        this.sessionRegistry = Objects.requireNonNull(sessionRegistry, "sessionRegistry must not be null");
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession session) throws IOException {
        UUID userId = resolveUserId(session);
        if (userId == null) {
            session.close(CloseStatus.POLICY_VIOLATION.withReason("Authenticated user required"));
            return;
        }
        sessionRegistry.register(userId, session);
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus status) {
        sessionRegistry.unregister(session);
    }

    @Override
    public void handleTransportError(WebSocketSession session, Throwable exception) throws Exception {
        sessionRegistry.unregister(session);
        if (session.isOpen()) {
            session.close(CloseStatus.SERVER_ERROR);
        }
    }

    private static UUID resolveUserId(WebSocketSession session) {
        Object attr = session.getAttributes().get(NotificationWebSocketSessionRegistry.USER_ID_ATTRIBUTE);
        if (attr instanceof UUID uuid) {
            return uuid;
        }
        Principal principal = session.getPrincipal();
        if (principal instanceof Authentication auth && auth.getPrincipal() instanceof CurrentUser currentUser) {
            return currentUser.userId();
        }
        return null;
    }
}
