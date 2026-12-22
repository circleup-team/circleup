package com.circleup.group.notifications;

import com.circleup.common.security.CurrentUser;
import java.util.Arrays;
import java.util.Map;
import java.util.Objects;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;
import org.springframework.web.socket.server.HandshakeInterceptor;

/**
 * Registers the {@code /ws/notifications} WebSocket endpoint matching APISIX's WebSocket route
 * and binds the authenticated {@link CurrentUser} during the HTTP handshake.
 */
@Configuration
@EnableWebSocket
public class NotificationWebSocketConfig implements WebSocketConfigurer {

    private final NotificationWebSocketHandler webSocketHandler;
    private final String[] allowedOriginPatterns;

    public NotificationWebSocketConfig(
            NotificationWebSocketHandler webSocketHandler,
            @Value("${circleup.websocket.allowed-origin-patterns:http://localhost:*,https://localhost:*,http://127.0.0.1:*,https://127.0.0.1:*}")
            String allowedOriginPatterns
    ) {
        this.webSocketHandler = Objects.requireNonNull(webSocketHandler, "webSocketHandler must not be null");
        this.allowedOriginPatterns = Arrays.stream(allowedOriginPatterns.split(","))
                .map(String::trim)
                .filter(s -> !s.isEmpty())
                .toArray(String[]::new);
    }

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        registry.addHandler(webSocketHandler, "/ws/notifications", "/ws/notifications/**")
                .addInterceptors(new AuthenticatedUserHandshakeInterceptor())
                .setAllowedOriginPatterns(allowedOriginPatterns);
    }

    static final class AuthenticatedUserHandshakeInterceptor implements HandshakeInterceptor {

        @Override
        public boolean beforeHandshake(
                ServerHttpRequest request,
                ServerHttpResponse response,
                WebSocketHandler wsHandler,
                Map<String, Object> attributes
        ) {
            Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
            if (authentication != null && authentication.getPrincipal() instanceof CurrentUser currentUser) {
                attributes.put(NotificationWebSocketSessionRegistry.USER_ID_ATTRIBUTE, currentUser.userId());
                return true;
            }
            return false;
        }

        @Override
        public void afterHandshake(
                ServerHttpRequest request,
                ServerHttpResponse response,
                WebSocketHandler wsHandler,
                Exception exception
        ) {
            // No post-handshake state needed.
        }
    }
}
