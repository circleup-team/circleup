package com.circleup.call.livekit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

class LiveKitClientTest {

    private static final String SECRET = "circleup-test-secret-0000000000000000";
    private static final Instant NOW = Instant.parse("2026-12-21T10:00:00Z");

    private final JsonMapper jsonMapper = JsonMapper.builder().build();
    private final LiveKitTokenSigner signer =
            new LiveKitTokenSigner("devkey", SECRET, jsonMapper, Clock.fixed(NOW, ZoneOffset.UTC));

    private final AtomicReference<String> path = new AtomicReference<>();
    private final AtomicReference<String> authorization = new AtomicReference<>();
    private final AtomicReference<String> body = new AtomicReference<>();
    private volatile int responseStatus = 200;
    private HttpServer server;

    @BeforeEach
    void startFakeLiveKit() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            path.set(exchange.getRequestURI().getPath());
            authorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
            body.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            byte[] response = (responseStatus == 200 ? "{\"name\":\"r\"}" : "{\"code\":\"internal\"}")
                    .getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(responseStatus, response.length);
            exchange.getResponseBody().write(response);
            exchange.close();
        });
        server.start();
    }

    @AfterEach
    void stopFakeLiveKit() {
        server.stop(0);
    }

    @Test
    void aServiceTokenIsAnHs256JwtFromTheApiKeyWithOnlyTheAskedGrants() {
        String token = signer.serviceToken("roomCreate");

        String[] parts = token.split("\\.");
        assertThat(parts).hasSize(3);
        assertThat(parts[2]).isEqualTo(hmac(parts[0] + "." + parts[1]));
        assertThat(decode(parts[0]).get("alg").asString()).isEqualTo("HS256");

        JsonNode claims = decode(parts[1]);
        assertThat(claims.get("iss").asString()).isEqualTo("devkey");
        assertThat(claims.has("sub")).isFalse();
        assertThat(claims.get("nbf").asLong()).isEqualTo(NOW.getEpochSecond() - 10);
        assertThat(claims.get("exp").asLong()).isEqualTo(NOW.getEpochSecond() + 60);
        assertThat(claims.get("video").properties()).hasSize(1);
        assertThat(claims.get("video").get("roomCreate").asBoolean()).isTrue();
    }

    @Test
    void createsARoomThroughTheTwirpRoomService() {
        client(Duration.ofSeconds(2)).createRoom("call-1", 8, Duration.ofMinutes(5), Map.of("callId", "c-1"));

        assertThat(path.get()).isEqualTo("/twirp/livekit.RoomService/CreateRoom");
        assertThat(authorization.get()).startsWith("Bearer ");
        String jwtPayload = authorization.get().substring("Bearer ".length()).split("\\.")[1];
        assertThat(decode(jwtPayload).get("video").get("roomCreate").asBoolean()).isTrue();

        JsonNode request = jsonMapper.readTree(body.get());
        assertThat(request.get("name").asString()).isEqualTo("call-1");
        assertThat(request.get("max_participants").asInt()).isEqualTo(8);
        assertThat(request.get("empty_timeout").asLong()).isEqualTo(300);
        assertThat(jsonMapper.readTree(request.get("metadata").asString()).get("callId").asString())
                .isEqualTo("c-1");
    }

    @Test
    void aJoinTokenLetsOneUserIntoOneRoomWithTheGivenSources() {
        LiveKitTokenSigner.JoinToken token = signer.joinToken("call-1", "user-1", Map.of("callId", "c-1"),
                List.of(LiveKitTokenSigner.SOURCE_MICROPHONE), Duration.ofMinutes(10));

        String[] parts = token.token().split("\\.");
        assertThat(parts[2]).isEqualTo(hmac(parts[0] + "." + parts[1]));
        assertThat(token.expiresAt()).isEqualTo(NOW.plus(Duration.ofMinutes(10)));
        assertThat(token.toString()).doesNotContain(token.token());

        JsonNode claims = decode(parts[1]);
        assertThat(claims.get("sub").asString()).isEqualTo("user-1");
        assertThat(claims.get("exp").asLong()).isEqualTo(NOW.getEpochSecond() + 600);
        assertThat(jsonMapper.readTree(claims.get("metadata").asString()).get("callId").asString()).isEqualTo("c-1");
        JsonNode video = claims.get("video");
        assertThat(video.get("room").asString()).isEqualTo("call-1");
        assertThat(video.get("roomJoin").asBoolean()).isTrue();
        assertThat(video.get("canPublish").asBoolean()).isTrue();
        assertThat(video.get("canSubscribe").asBoolean()).isTrue();
        assertThat(video.get("canUpdateOwnMetadata").asBoolean()).isFalse();
        assertThat(video.get("canPublishSources").valueStream().map(JsonNode::asString).toList())
                .containsExactly("microphone");
    }

    @Test
    void aJoinTokenWithoutSourcesCannotPublish() {
        String token = signer.joinToken("call-1", "user-1", Map.of(), List.of(), Duration.ofMinutes(1)).token();

        JsonNode claims = decode(token.split("\\.")[1]);
        assertThat(claims.get("video").get("canPublish").asBoolean()).isFalse();
        assertThat(claims.has("metadata")).isFalse();
    }

    @Test
    void deletesARoom() {
        client(Duration.ofSeconds(2)).deleteRoom("call-1");

        assertThat(path.get()).isEqualTo("/twirp/livekit.RoomService/DeleteRoom");
        assertThat(jwtVideo().get("roomCreate").asBoolean()).isTrue();
        assertThat(jsonMapper.readTree(body.get()).get("room").asString()).isEqualTo("call-1");
    }

    @Test
    void removesAParticipantWithAnAdminTokenForThatRoomOnly() {
        client(Duration.ofSeconds(2)).removeParticipant("call-1", "user-1");

        assertThat(path.get()).isEqualTo("/twirp/livekit.RoomService/RemoveParticipant");
        JsonNode video = jwtVideo();
        assertThat(video.get("roomAdmin").asBoolean()).isTrue();
        assertThat(video.get("room").asString()).isEqualTo("call-1");
        JsonNode request = jsonMapper.readTree(body.get());
        assertThat(request.get("room").asString()).isEqualTo("call-1");
        assertThat(request.get("identity").asString()).isEqualTo("user-1");
    }

    @Test
    void aRoomOrParticipantThatIsAlreadyGoneIsNotAnErrorButARoomToCreateIs() {
        responseStatus = 404;
        LiveKitRoomClient client = client(Duration.ofSeconds(2));

        client.deleteRoom("call-1");
        client.removeParticipant("call-1", "user-1");
        assertThatThrownBy(() -> client.createRoom("call-1", 8, Duration.ofMinutes(5), Map.of()))
                .isInstanceOf(LiveKitException.class);
    }

    @Test
    void wsUrlMustBeAWebSocketAddress() {
        assertThatThrownBy(() -> new LiveKitProperties("http://lk", "http://lk", "devkey", SECRET, null, null, null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("ws-url");
        assertThatThrownBy(() -> new LiveKitProperties("http://lk", "wss://lk", "devkey", SECRET, null, null,
                Duration.ZERO))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("join-token-ttl");
        LiveKitProperties properties = new LiveKitProperties("http://lk", " wss://lk.example.com/ ", "devkey", SECRET,
                null, null, null);
        assertThat(properties.wsUrl()).isEqualTo("wss://lk.example.com");
        assertThat(properties.joinTokenTtl()).isEqualTo(Duration.ofMinutes(10));
    }

    @Test
    void aRefusalFromLiveKitIsALiveKitException() {
        responseStatus = 500;

        assertThatThrownBy(() -> client(Duration.ofSeconds(2))
                .createRoom("call-1", 8, Duration.ofMinutes(5), Map.of()))
                .isInstanceOf(LiveKitException.class)
                .hasMessageContaining("CreateRoom");
    }

    @Test
    void anUnreachableLiveKitIsALiveKitException() {
        int port = server.getAddress().getPort();
        server.stop(0);

        LiveKitRoomClient client = new LiveKitRoomClient(
                properties("http://127.0.0.1:" + port, Duration.ofSeconds(1)), signer, jsonMapper);
        assertThatThrownBy(() -> client.createRoom("call-1", 8, Duration.ofMinutes(5), Map.of()))
                .isInstanceOf(LiveKitException.class);
    }

    @Test
    void refusesASecretThatIsTooShortAndHidesItFromToString() {
        assertThatThrownBy(() -> new LiveKitProperties("http://lk", "ws://lk", "devkey", "short", null, null, null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("api-secret");

        LiveKitProperties properties =
                new LiveKitProperties("http://lk/", "ws://lk/", "devkey", SECRET, null, null, null);
        assertThat(properties.apiUrl()).isEqualTo("http://lk");
        assertThat(properties.roomEmptyTimeout()).isEqualTo(Duration.ofMinutes(5));
        assertThat(properties.toString()).doesNotContain(SECRET);
    }

    private LiveKitRoomClient client(Duration timeout) {
        return new LiveKitRoomClient(
                properties("http://127.0.0.1:" + server.getAddress().getPort() + "/", timeout), signer, jsonMapper);
    }

    private static LiveKitProperties properties(String url, Duration timeout) {
        return new LiveKitProperties(url, "ws://lk", "devkey", SECRET, Duration.ofMinutes(5), timeout, null);
    }

    private JsonNode jwtVideo() {
        assertThat(authorization.get()).startsWith("Bearer ");
        return decode(authorization.get().substring("Bearer ".length()).split("\\.")[1]).get("video");
    }

    private JsonNode decode(String base64Url) {
        return jsonMapper.readTree(new String(Base64.getUrlDecoder().decode(base64Url), StandardCharsets.UTF_8));
    }

    private static String hmac(String input) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(SECRET.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            return Base64.getUrlEncoder().withoutPadding()
                    .encodeToString(mac.doFinal(input.getBytes(StandardCharsets.US_ASCII)));
        } catch (Exception ex) {
            throw new IllegalStateException(ex);
        }
    }
}
