package com.circleup.call.livekit;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import tools.jackson.databind.json.JsonMapper;

/**
 * Signs LiveKit access tokens: JWTs signed with HS256 using the API secret, issued by the API key,
 * whose {@code video} claim lists what the bearer may do.
 */
public class LiveKitTokenSigner {

    /** LiveKit's name for the microphone in {@code canPublishSources}. */
    public static final String SOURCE_MICROPHONE = "microphone";
    /** LiveKit's name for the camera in {@code canPublishSources}. */
    public static final String SOURCE_CAMERA = "camera";
    /** LiveKit's name for a shared screen in {@code canPublishSources}. */
    public static final String SOURCE_SCREEN = "screen_share";
    /** LiveKit's name for the sound of a shared screen or tab in {@code canPublishSources}. */
    public static final String SOURCE_SCREEN_AUDIO = "screen_share_audio";

    /** Allowance for clocks that are a little apart. */
    private static final long NOT_BEFORE_LEEWAY_SECONDS = 10;
    private static final Base64.Encoder BASE64_URL = Base64.getUrlEncoder().withoutPadding();
    private static final String HEADER = BASE64_URL.encodeToString(
            "{\"alg\":\"HS256\",\"typ\":\"JWT\"}".getBytes(StandardCharsets.UTF_8));

    private final String apiKey;
    private final SecretKeySpec key;
    private final JsonMapper jsonMapper;
    private final Clock clock;

    public LiveKitTokenSigner(String apiKey, String apiSecret, JsonMapper jsonMapper, Clock clock) {
        this.apiKey = Objects.requireNonNull(apiKey, "apiKey must not be null");
        this.key = new SecretKeySpec(
                Objects.requireNonNull(apiSecret, "apiSecret must not be null").getBytes(StandardCharsets.UTF_8),
                "HmacSHA256");
        this.jsonMapper = Objects.requireNonNull(jsonMapper, "jsonMapper must not be null");
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
    }

    /**
     * A join token with its expiry.
     */
    public record JoinToken(String token, Instant expiresAt) {

        @Override
        public String toString() {
            return "JoinToken[token=<hidden>, expiresAt=" + expiresAt + "]";
        }
    }

    /**
     * A token that lets one user into one room (FR-CALL-03). The user may listen and watch, send
     * data messages, and publish only the given sources: LiveKit refuses a camera track from someone
     * whose token leaves it out, whatever their app does.
     *
     * @param identity       the user's ID; LiveKit lets one connection per identity into a room
     * @param metadata       stored as JSON with the participant; everyone in the room can read it
     * @param publishSources e.g. {@link #SOURCE_MICROPHONE} and {@link #SOURCE_CAMERA}
     */
    public JoinToken joinToken(String room, String identity, Map<String, String> metadata,
                               List<String> publishSources, Duration ttl) {
        Objects.requireNonNull(room, "room must not be null");
        Objects.requireNonNull(identity, "identity must not be null");
        Map<String, Object> video = new LinkedHashMap<>();
        video.put("room", room);
        video.put("roomJoin", true);
        video.put("canSubscribe", true);
        video.put("canPublish", !publishSources.isEmpty());
        video.put("canPublishData", true);
        video.put("canPublishSources", List.copyOf(publishSources));
        video.put("canUpdateOwnMetadata", false);

        Map<String, Object> extra = new LinkedHashMap<>();
        if (metadata != null && !metadata.isEmpty()) {
            extra.put("metadata", jsonMapper.writeValueAsString(metadata));
        }
        Instant now = clock.instant();
        Instant expiresAt = Instant.ofEpochSecond(now.getEpochSecond() + ttl.toSeconds());
        return new JoinToken(sign(identity, video, ttl, extra, now), expiresAt);
    }

    /**
     * A short-lived token for Call Service's own calls to the LiveKit server API.
     *
     * @param grants video grants, e.g. {@code roomCreate} or {@code roomList}
     */
    public String serviceToken(String... grants) {
        return sign(null, grants(null, grants), Duration.ofMinutes(1));
    }

    /**
     * A short-lived service token for one room, needed for {@code roomAdmin} requests.
     */
    public String serviceTokenForRoom(String room, String... grants) {
        return sign(null, grants(Objects.requireNonNull(room, "room must not be null"), grants), Duration.ofMinutes(1));
    }

    /**
     * @param identity the {@code sub} claim; null for a service token
     * @param video    the {@code video} claim
     * @param ttl      how long the token is valid
     */
    public String sign(String identity, Map<String, Object> video, Duration ttl) {
        return sign(identity, video, ttl, Map.of(), clock.instant());
    }

    private String sign(String identity, Map<String, Object> video, Duration ttl, Map<String, Object> extra,
                        Instant at) {
        long now = at.getEpochSecond();
        Map<String, Object> claims = new LinkedHashMap<>();
        claims.put("iss", apiKey);
        if (identity != null) {
            claims.put("sub", identity);
        }
        claims.put("nbf", now - NOT_BEFORE_LEEWAY_SECONDS);
        claims.put("exp", now + ttl.toSeconds());
        claims.putAll(extra);
        claims.put("video", video);

        String signingInput = HEADER + "." + BASE64_URL.encodeToString(jsonMapper.writeValueAsBytes(claims));
        return signingInput + "." + BASE64_URL.encodeToString(hmac(signingInput));
    }

    private static Map<String, Object> grants(String room, String... grants) {
        Map<String, Object> video = new LinkedHashMap<>();
        if (room != null) {
            video.put("room", room);
        }
        for (String grant : grants) {
            video.put(grant, true);
        }
        return video;
    }

    private byte[] hmac(String signingInput) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(key);
            return mac.doFinal(signingInput.getBytes(StandardCharsets.US_ASCII));
        } catch (GeneralSecurityException ex) {
            throw new IllegalStateException("HmacSHA256 is not available", ex);
        }
    }
}
