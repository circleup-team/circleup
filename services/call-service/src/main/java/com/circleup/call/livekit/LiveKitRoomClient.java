package com.circleup.call.livekit;

import java.net.http.HttpClient;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import tools.jackson.databind.json.JsonMapper;

/**
 * Calls LiveKit's {@code RoomService} (Twirp over HTTP, JSON bodies).
 */
public class LiveKitRoomClient {

    private static final String ROOM_SERVICE = "/twirp/livekit.RoomService/";

    private final RestClient http;
    private final LiveKitTokenSigner signer;
    private final JsonMapper jsonMapper;

    public LiveKitRoomClient(LiveKitProperties properties, LiveKitTokenSigner signer, JsonMapper jsonMapper) {
        Objects.requireNonNull(properties, "properties must not be null");
        this.signer = Objects.requireNonNull(signer, "signer must not be null");
        this.jsonMapper = Objects.requireNonNull(jsonMapper, "jsonMapper must not be null");

        Duration timeout = properties.requestTimeout();
        JdkClientHttpRequestFactory requestFactory = new JdkClientHttpRequestFactory(
                HttpClient.newBuilder().connectTimeout(timeout).build());
        requestFactory.setReadTimeout(timeout);
        this.http = RestClient.builder()
                .baseUrl(properties.apiUrl() + ROOM_SERVICE)
                .requestFactory(requestFactory)
                .build();
    }

    /**
     * Creates a room for a call before anyone joins, so its limits are set by Call Service and not
     * by LiveKit's defaults.
     *
     * @param maxParticipants LiveKit refuses anyone past this number (R-CALL-2)
     * @param emptyTimeout    LiveKit removes the room if nobody joins within this time
     * @param metadata        stored with the room; readable by everyone in it
     * @throws LiveKitException if LiveKit cannot be reached or refuses
     */
    public void createRoom(String name, int maxParticipants, Duration emptyTimeout, Map<String, String> metadata) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("name", name);
        body.put("empty_timeout", emptyTimeout.toSeconds());
        body.put("max_participants", maxParticipants);
        body.put("metadata", jsonMapper.writeValueAsString(metadata));
        post("CreateRoom", body, "roomCreate");
    }

    private void post(String method, Map<String, Object> body, String grant) {
        try {
            http.post()
                    .uri(method)
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + signer.serviceToken(grant))
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(jsonMapper.writeValueAsString(body))
                    .retrieve()
                    .toBodilessEntity();
        } catch (RestClientException ex) {
            throw new LiveKitException("LiveKit " + method + " failed: " + ex.getMessage(), ex);
        }
    }
}
