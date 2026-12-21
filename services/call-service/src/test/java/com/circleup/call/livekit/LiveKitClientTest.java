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
        assertThatThrownBy(() -> new LiveKitProperties("http://lk", "devkey", "short", null, null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("api-secret");

        LiveKitProperties properties = new LiveKitProperties("http://lk/", "devkey", SECRET, null, null);
        assertThat(properties.apiUrl()).isEqualTo("http://lk");
        assertThat(properties.roomEmptyTimeout()).isEqualTo(Duration.ofMinutes(5));
        assertThat(properties.toString()).doesNotContain(SECRET);
    }

    private LiveKitRoomClient client(Duration timeout) {
        return new LiveKitRoomClient(
                properties("http://127.0.0.1:" + server.getAddress().getPort() + "/", timeout), signer, jsonMapper);
    }

    private static LiveKitProperties properties(String url, Duration timeout) {
        return new LiveKitProperties(url, "devkey", SECRET, Duration.ofMinutes(5), timeout);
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
