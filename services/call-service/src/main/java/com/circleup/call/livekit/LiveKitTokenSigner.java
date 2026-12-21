package com.circleup.call.livekit;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.time.Clock;
import java.time.Duration;
import java.util.Base64;
import java.util.LinkedHashMap;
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
     * A short-lived token for Call Service's own calls to the LiveKit server API.
     *
     * @param grants video grants, e.g. {@code roomCreate} or {@code roomList}
     */
    public String serviceToken(String... grants) {
        Map<String, Object> video = new LinkedHashMap<>();
        for (String grant : grants) {
            video.put(grant, true);
        }
        return sign(null, video, Duration.ofMinutes(1));
    }

    /**
     * @param identity the {@code sub} claim; null for a service token
     * @param video    the {@code video} claim
     * @param ttl      how long the token is valid
     */
    public String sign(String identity, Map<String, Object> video, Duration ttl) {
        long now = clock.instant().getEpochSecond();
        Map<String, Object> claims = new LinkedHashMap<>();
        claims.put("iss", apiKey);
        if (identity != null) {
            claims.put("sub", identity);
        }
        claims.put("nbf", now - NOT_BEFORE_LEEWAY_SECONDS);
        claims.put("exp", now + ttl.toSeconds());
        claims.put("video", video);

        String signingInput = HEADER + "." + BASE64_URL.encodeToString(jsonMapper.writeValueAsBytes(claims));
        return signingInput + "." + BASE64_URL.encodeToString(hmac(signingInput));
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
