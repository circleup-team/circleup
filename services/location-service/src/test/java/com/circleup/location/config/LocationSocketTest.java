package com.circleup.location.config;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import com.circleup.common.security.CurrentUser;
import com.circleup.location.grpc.client.GroupClient;
import com.circleup.location.service.PositionStream.*;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpHeaders;
import org.springframework.http.server.*;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.socket.*;
import tools.jackson.databind.ObjectMapper;

class LocationSocketTest {
    final UUID group = UUID.randomUUID(), viewer = UUID.randomUUID(), id = UUID.randomUUID();
    final GroupClient groups = mock(GroupClient.class);
    final StringRedisTemplate redis = mock(StringRedisTemplate.class);
    final ObjectMapper json = new ObjectMapper();
    final String origin = "https://localhost:5173";
    final LocationSocket handler = new LocationSocket(groups, redis, json, Clock.systemUTC(), origin);
    final WebSocketSession socket = mock(WebSocketSession.class);
    final ServerHttpRequest request = mock(ServerHttpRequest.class);
    final ServerHttpResponse response = mock(ServerHttpResponse.class);
    final Map<String,Object> attrs = new HashMap<>();
    final HttpHeaders headers = new HttpHeaders();

    @BeforeEach void setup() {
        when(request.getURI()).thenReturn(URI.create("https://localhost/ws/location?groupId=" + group));
        when(request.getHeaders()).thenReturn(headers);
        headers.setOrigin(origin);
        String claims = json.writeValueAsString(Map.of("exp", 4102444800L, "sub", viewer, "jti", "test"));
        headers.set("Sec-WebSocket-Protocol", "bearer, header." +
                Base64.getUrlEncoder().withoutPadding().encodeToString(claims.getBytes(StandardCharsets.UTF_8)) + ".sig");
        when(groups.isMember(group, viewer)).thenReturn(true);
        when(redis.hasKey("location:share:" + id)).thenReturn(true);
        when(socket.getAttributes()).thenReturn(attrs);
        when(socket.getId()).thenReturn("viewer");
        when(socket.isOpen()).thenReturn(true);
    }

    void authenticate() {
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(
                new CurrentUser(viewer, "USER", "south"), null, List.of()));
    }

    @AfterEach void close() {
        handler.afterConnectionClosed(socket, CloseStatus.NORMAL);
        SecurityContextHolder.clearContext();
    }

    @Test void rejectsInvalidHandshake() {
        assertThat(handler.beforeHandshake(request, response, handler, attrs)).isFalse();
        authenticate();
        headers.setOrigin("https://other.example");
        assertThat(handler.beforeHandshake(request, response, handler, attrs)).isFalse();
        headers.setOrigin(origin);
        when(groups.isMember(group, viewer)).thenReturn(false);
        assertThat(handler.beforeHandshake(request, response, handler, attrs)).isFalse();
        when(groups.isMember(group, viewer)).thenReturn(true);
        when(request.getURI()).thenReturn(URI.create("https://localhost/ws/location?groupId=1-1-1-1-1"));
        assertThat(handler.beforeHandshake(request, response, handler, attrs)).isFalse();
        assertThat(attrs).isEmpty();
    }

    @Test void tcLoc05NonMemberGetsForbiddenWithoutSubscription() throws Exception {
        authenticate();
        when(groups.isMember(group, viewer)).thenReturn(false);
        assertThat(handler.beforeHandshake(request, response, handler, attrs)).isFalse();
        verify(groups).isMember(group, viewer);
        verify(response).setStatusCode(org.springframework.http.HttpStatus.FORBIDDEN);
        assertThat(attrs).isEmpty();
    }

    @Test void tcLoc03SecondSubscriberReceivesTheSamePosition() throws Exception {
        authenticate();
        assertThat(handler.beforeHandshake(request, response, handler, attrs)).isTrue();
        handler.afterConnectionEstablished(socket);
        var second = mock(WebSocketSession.class);
        var secondAttrs = new HashMap<String, Object>();
        when(second.getId()).thenReturn("second");
        when(second.getAttributes()).thenReturn(secondAttrs);
        when(second.isOpen()).thenReturn(true);
        UUID member = UUID.randomUUID();
        when(groups.isMember(group, member)).thenReturn(true);
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(
                new CurrentUser(member, "USER", "south"), null, List.of()));
        String claims = json.writeValueAsString(Map.of("exp", 4102444800L, "sub", member, "jti", "second"));
        headers.set("Sec-WebSocket-Protocol", "bearer, header." +
                Base64.getUrlEncoder().withoutPadding().encodeToString(claims.getBytes(StandardCharsets.UTF_8)) + ".sig");
        assertThat(handler.beforeHandshake(request, response, handler, secondAttrs)).isTrue();
        handler.afterConnectionEstablished(second);
        try {
            var event = new Event(Kind.POSITION, id, group, UUID.randomUUID(), 1.25, 2.5);
            handler.dispatch("location:group:" + group, json.writeValueAsBytes(event));
            for (var subscriber : List.of(socket, second)) {
                var frame = org.mockito.ArgumentCaptor.forClass(TextMessage.class);
                verify(subscriber, timeout(3000)).sendMessage(frame.capture());
                assertThat(json.readValue(frame.getValue().getPayload(), Event.class)).isEqualTo(event);
            }
        } finally {
            handler.afterConnectionClosed(second, CloseStatus.NORMAL);
        }
    }

    @Test void orderedEventsAndRevocation() throws Exception {
        authenticate();
        assertThat(handler.beforeHandshake(request, response, handler, attrs)).isTrue();
        handler.afterConnectionEstablished(socket);
        UUID owner = UUID.randomUUID();
        String channel = "location:group:" + group;
        byte[] update = json.writeValueAsBytes(new Event(Kind.POSITION, id, group, owner, 1.25, 2.5));
        handler.dispatch("location:group:" + UUID.randomUUID(), update);
        UUID other = UUID.randomUUID();
        handler.dispatch("location:group:" + other, json.writeValueAsBytes(
                new Event(Kind.SHARE_ENDED, id, other, owner, null, null)));
        handler.dispatch(channel, update);
        handler.dispatch(channel, json.writeValueAsBytes(new Event(Kind.SHARE_ENDED, id, group, owner, null, null)));
        var messages = org.mockito.ArgumentCaptor.forClass(TextMessage.class);
        verify(socket, timeout(2000).times(2)).sendMessage(messages.capture());
        assertThat(messages.getAllValues().getFirst().getPayload()).contains("POSITION", owner.toString());
        assertThat(messages.getValue().getPayload()).contains("SHARE_ENDED");
        when(redis.hasKey("auth:blacklist:test")).thenReturn(true);
        handler.dispatch(channel, update);
        verify(socket, timeout(2000)).close(CloseStatus.POLICY_VIOLATION);
        verify(socket, times(2)).sendMessage(any());
    }

    @Test void disconnectRemovesSubscriber() throws Exception {
        authenticate();
        assertThat(handler.beforeHandshake(request, response, handler, attrs)).isTrue();
        handler.afterConnectionEstablished(socket);
        handler.afterConnectionClosed(socket, CloseStatus.NORMAL);
        handler.dispatch("location:group:" + group, json.writeValueAsBytes(
                new Event(Kind.SHARE_ENDED, id, group, viewer, null, null)));
        verify(socket, after(100).never()).sendMessage(any());
    }
}
