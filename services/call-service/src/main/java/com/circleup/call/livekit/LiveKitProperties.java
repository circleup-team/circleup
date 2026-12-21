package com.circleup.call.livekit;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * How Call Service reaches LiveKit ({@code circleup.call.livekit.*}).
 *
 * @param apiUrl           HTTP address of LiveKit's server API, e.g. {@code http://livekit:7880}
 * @param wsUrl            address that apps and browsers connect to, e.g. {@code wss://livekit.example.com};
 *                         handed out with each join token
 * @param apiKey           must match {@code LIVEKIT_KEYS} of the LiveKit server
 * @param apiSecret        signs the tokens; 32 characters or more
 * @param roomEmptyTimeout how long LiveKit keeps a room that nobody has joined or everybody has left
 * @param requestTimeout   limit for connecting to LiveKit and for each response
 * @param joinTokenTtl     how long a join token can be used to connect
 */
@ConfigurationProperties(prefix = "circleup.call.livekit")
public record LiveKitProperties(
        String apiUrl,
        String wsUrl,
        String apiKey,
        String apiSecret,
        Duration roomEmptyTimeout,
        Duration requestTimeout,
        Duration joinTokenTtl
) {

    static final int MIN_SECRET_LENGTH = 32;

    public LiveKitProperties {
        if (apiUrl == null || apiUrl.isBlank()) {
            throw new IllegalArgumentException("circleup.call.livekit.api-url must be set");
        }
        apiUrl = apiUrl.trim().replaceAll("/+$", "");
        if (wsUrl == null || !wsUrl.trim().matches("(?i)wss?://\\S+")) {
            throw new IllegalArgumentException(
                    "circleup.call.livekit.ws-url must be a WebSocket address (scheme wss, or ws on a laptop)");
        }
        wsUrl = wsUrl.trim().replaceAll("/+$", "");
        if (apiKey == null || apiKey.isBlank()) {
            throw new IllegalArgumentException("circleup.call.livekit.api-key must be set");
        }
        apiKey = apiKey.trim();
        if (apiSecret == null || apiSecret.length() < MIN_SECRET_LENGTH) {
            throw new IllegalArgumentException(
                    "circleup.call.livekit.api-secret must have at least " + MIN_SECRET_LENGTH + " characters");
        }
        roomEmptyTimeout = requirePositive(roomEmptyTimeout, Duration.ofMinutes(5), "room-empty-timeout");
        requestTimeout = requirePositive(requestTimeout, Duration.ofSeconds(3), "request-timeout");
        joinTokenTtl = requirePositive(joinTokenTtl, Duration.ofMinutes(10), "join-token-ttl");
    }

    private static Duration requirePositive(Duration value, Duration fallback, String name) {
        if (value == null) {
            return fallback;
        }
        if (value.isZero() || value.isNegative()) {
            throw new IllegalArgumentException("circleup.call.livekit." + name + " must be positive");
        }
        return value;
    }

    @Override
    public String toString() {
        return "LiveKitProperties[apiUrl=" + apiUrl + ", wsUrl=" + wsUrl + ", apiKey=" + apiKey
                + ", apiSecret=<hidden>, roomEmptyTimeout=" + roomEmptyTimeout + ", requestTimeout=" + requestTimeout
                + ", joinTokenTtl=" + joinTokenTtl + "]";
    }
}
