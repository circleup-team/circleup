package com.circleup.chat.live;

import com.circleup.common.security.CurrentUser;
import java.util.Arrays;
import java.util.Map;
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
 * Serves {@code /ws/chat} (APISIX route {@code chat-websocket}). The handshake is an ordinary
 * request through the security filter chain, so only a signed-in user gets a socket; APISIX
 * checks the token, which the browser passes as {@code ?token=} since it cannot set headers.
 */
@Configuration(proxyBeanMethods = false)
@EnableWebSocket
public class ChatWebSocketConfig implements WebSocketConfigurer {

    private final ChatWebSocketHandler handler;
    private final String[] allowedOriginPatterns;

    public ChatWebSocketConfig(
            ChatWebSocketHandler handler,
            @Value("${circleup.websocket.allowed-origin-patterns:http://localhost:*,https://localhost:*,"
                    + "http://127.0.0.1:*,https://127.0.0.1:*}") String allowedOriginPatterns
    ) {
        this.handler = handler;
        this.allowedOriginPatterns = Arrays.stream(allowedOriginPatterns.split(","))
                .map(String::trim)
                .filter(pattern -> !pattern.isEmpty())
                .toArray(String[]::new);
    }

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        registry.addHandler(handler, "/ws/chat")
                .addInterceptors(new SignedInUserInterceptor())
                .setAllowedOriginPatterns(allowedOriginPatterns);
    }

    /** Puts the signed-in user's ID on the session, or refuses the handshake. */
    static final class SignedInUserInterceptor implements HandshakeInterceptor {

        @Override
        public boolean beforeHandshake(
                ServerHttpRequest request,
                ServerHttpResponse response,
                WebSocketHandler wsHandler,
                Map<String, Object> attributes
        ) {
            Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
            if (authentication != null && authentication.getPrincipal() instanceof CurrentUser user) {
                attributes.put(ChatWebSocketHandler.USER_ID_ATTRIBUTE, user.userId());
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
            // Nothing to do.
        }
    }
}
