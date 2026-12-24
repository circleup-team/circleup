package com.circleup.location.config;

import com.circleup.common.security.CurrentUser;
import com.circleup.location.grpc.client.GroupClient;
import com.circleup.location.service.PositionStream.Event;
import com.circleup.location.service.PositionStream.Kind;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.util.*;
import java.util.concurrent.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.*;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.data.redis.listener.*;
import org.springframework.http.HttpStatus;
import org.springframework.http.server.*;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.socket.*;
import org.springframework.web.socket.config.annotation.*;
import org.springframework.web.socket.handler.TextWebSocketHandler;
import org.springframework.web.socket.server.HandshakeInterceptor;
import tools.jackson.databind.ObjectMapper;

@Configuration(proxyBeanMethods = false)
@EnableWebSocket
public class LocationSocket extends TextWebSocketHandler implements WebSocketConfigurer,
        HandshakeInterceptor, SubProtocolCapable {
    // One atomic Redis round trip per position. A revoked viewer always takes precedence.
    static final DefaultRedisScript<Long> POSITION_ACCESS = new DefaultRedisScript<>("""
            if redis.call('EXISTS', KEYS[1]) == 1 then return -1 end
            return redis.call('EXISTS', KEYS[2])
            """, Long.class);

    record Subscription(UUID group, UUID user, long expiry, String jti) {}
    private final Map<String, Client> clients = new ConcurrentHashMap<>();
    private final GroupClient groups;
    private final StringRedisTemplate redis;
    private final ObjectMapper json;
    private final Clock clock;
    private final List<String> origins;

    public LocationSocket(GroupClient groups, StringRedisTemplate redis, ObjectMapper json, Clock clock,
            @Value("${LOCATION_WS_ORIGINS:http://localhost:5173,https://localhost:5173,https://localhost:9443}") String origins) {
        this.groups = groups;
        this.redis = redis;
        this.json = json;
        this.clock = clock;
        this.origins = List.of(origins.split(","));
    }

    @Bean
    RedisMessageListenerContainer locationListener(RedisConnectionFactory factory) {
        var listener = new RedisMessageListenerContainer();
        listener.setConnectionFactory(factory);
        // Preserve Redis channel order. Dispatch only enqueues, never blocks on network I/O.
        listener.setSubscriptionExecutor(new org.springframework.core.task.SimpleAsyncTaskExecutor("location-sub-"));
        listener.setTaskExecutor(Runnable::run);
        listener.addMessageListener((message, pattern) -> dispatch(
                new String(message.getChannel(), StandardCharsets.UTF_8), message.getBody()),
                new PatternTopic("location:group:*"));
        return listener;
    }

    void dispatch(String channel, byte[] payload) {
        Event event;
        try {
            event = json.readValue(payload, Event.class);
        } catch (RuntimeException malformed) {
            return;
        }
        if (event == null || event.type() == null || event.shareId() == null || event.userId() == null
                || event.groupId() == null || !channel.equals("location:group:" + event.groupId())) return;
        clients.values().forEach(client -> {
            if (client.sub.group().equals(event.groupId()) && !client.queue.offer(event)) client.drop();
        });
    }

    @Override public List<String> getSubProtocols() { return List.of("bearer"); }

    @Override public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        registry.addHandler(this, "/ws/location").addInterceptors(this)
                .setAllowedOrigins(origins.toArray(String[]::new));
    }

    @Override public boolean beforeHandshake(ServerHttpRequest request, ServerHttpResponse response,
            WebSocketHandler handler, Map<String, Object> attributes) {
        var auth = SecurityContextHolder.getContext().getAuthentication();
        var headers = request.getHeaders();
        response.setStatusCode(HttpStatus.FORBIDDEN);
        if (auth == null || !auth.isAuthenticated() || !(auth.getPrincipal() instanceof CurrentUser user)
                || headers.getOrigin() == null || !origins.contains(headers.getOrigin())
                || headers.containsHeader("Authorization")) return false;
        String query = request.getURI().getRawQuery();
        if (query == null || !query.startsWith("groupId=")) return false;
        try {
            UUID group = UUID.fromString(query.substring(8));
            if (!query.equalsIgnoreCase("groupId=" + group)) return false;
            // APISIX verified this sole credential. Read only its expiry and revocation handle.
            var protocols = headers.get("Sec-WebSocket-Protocol");
            if (protocols == null || protocols.size() != 1) return false;
            String[] pair = protocols.getFirst().split(",", -1);
            if (pair.length != 2 || !"bearer".equals(pair[0].trim())) return false;
            String[] jwt = pair[1].trim().split("[.]", -1);
            if (jwt.length != 3 || jwt[0].isBlank() || jwt[2].isBlank()) return false;
            var claims = json.readTree(Base64.getUrlDecoder().decode(jwt[1]));
            if (!user.userId().toString().equals(claims.path("sub").asString())) return false;
            var sub = new Subscription(group, user.userId(), claims.path("exp").asLong(),
                    claims.path("jti").asString(""));
            if (sub.jti().isBlank() || !allowed(sub)) return false;
            attributes.put("subscription", sub);
            response.setStatusCode(HttpStatus.SWITCHING_PROTOCOLS);
            return true;
        } catch (RuntimeException invalid) {
            return false;
        }
    }

    private boolean allowed(Subscription sub) {
        return groups.isMember(sub.group(), sub.user())
                && Boolean.FALSE.equals(redis.hasKey("auth:blacklist:" + sub.jti()))
                && clock.instant().getEpochSecond() < sub.expiry();
    }

    @Override public void afterHandshake(ServerHttpRequest request, ServerHttpResponse response,
            WebSocketHandler handler, Exception failure) {}

    @Override public void afterConnectionEstablished(WebSocketSession socket) {
        var client = new Client(socket);
        clients.put(socket.getId(), client);
        Thread.startVirtualThread(client::send);
    }

    @Override public void afterConnectionClosed(WebSocketSession socket, CloseStatus status) {
        var client = clients.remove(socket.getId());
        if (client != null) client.workerInterrupt();
    }

    @Override public void handleTransportError(WebSocketSession socket, Throwable failure) {
        var client = clients.get(socket.getId());
        if (client != null) client.drop();
    }

    @Override protected void handleTextMessage(WebSocketSession socket, TextMessage ignored) {
        handleTransportError(socket, null);
    }

    @Scheduled(fixedDelay = 1000)
    void sweep() {
        clients.values().forEach(c -> {
            long since = c.sendingSince;
            if (clock.instant().getEpochSecond() >= c.sub.expiry()
                    || (since != 0 && System.nanoTime() - since > TimeUnit.SECONDS.toNanos(5))) c.drop();
        });
    }

    private final class Client {
        final WebSocketSession socket;
        final Subscription sub;
        final BlockingQueue<Event> queue = new ArrayBlockingQueue<>(512);
        volatile Thread worker;
        volatile long sendingSince;

        Client(WebSocketSession socket) {
            this.socket = socket;
            sub = (Subscription) socket.getAttributes().get("subscription");
        }

        void send() {
            worker = Thread.currentThread();
            try {
                // Snapshot only the events already queued for this group and subscriber.
                // Never carry a membership decision across batches or a blocked write.
                var batch = new ArrayList<Event>(16);
                while (clients.get(socket.getId()) == this) {
                    batch.clear();
                    batch.add(queue.take());
                    queue.drainTo(batch, 15);
                    long checked = 0;
                    for (Event event : batch) {
                        if (checked == 0 || System.nanoTime() - checked >= TimeUnit.MILLISECONDS.toNanos(5)) {
                            if (!groups.isMember(sub.group(), sub.user())) return;
                            checked = System.nanoTime();
                        }
                        String blacklist = "auth:blacklist:" + sub.jti();
                        if (event.type() == Kind.POSITION) {
                            Long access = redis.execute(POSITION_ACCESS,
                                    List.of(blacklist, "location:share:" + event.shareId()));
                            if (Long.valueOf(0).equals(access)) continue;
                            if (!Long.valueOf(1).equals(access)) return;
                        } else if (!Boolean.FALSE.equals(redis.hasKey(blacklist))) return;
                        if (clock.instant().getEpochSecond() >= sub.expiry()) return;
                        if (clients.get(socket.getId()) != this || !socket.isOpen()) return;
                        sendingSince = System.nanoTime();
                        socket.sendMessage(new TextMessage(json.writeValueAsString(event)));
                        sendingSince = 0;
                    }
                }
            } catch (Exception unavailable) {
                // Fail closed without logging a payload or handshake headers.
            } finally {
                drop();
            }
        }

        void workerInterrupt() {
            if (worker != null && worker != Thread.currentThread()) worker.interrupt();
        }

        void drop() {
            if (!clients.remove(socket.getId(), this)) return;
            workerInterrupt();
            Thread.startVirtualThread(() -> {
                try { socket.close(CloseStatus.POLICY_VIOLATION); }
                catch (Exception ignored) { /* already disconnected */ }
            });
        }
    }
}
