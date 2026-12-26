package com.circleup.payment;

import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.HexFormat;
import java.util.Map;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;

@Component
class RazorpayClient {
    private final String keyId;
    private final String secret;
    private final RestClient http;

    RazorpayClient(@Value("${RAZORPAY_KEY_ID:}") String keyId,
                   @Value("${RAZORPAY_KEY_SECRET:}") String secret) {
        this.keyId = keyId;
        this.secret = secret;
        var factory = new JdkClientHttpRequestFactory(HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(3)).build());
        factory.setReadTimeout(Duration.ofSeconds(8));
        http = RestClient.builder().baseUrl("https://api.razorpay.com/v1")
                .requestFactory(factory).defaultHeaders(h -> h.setBasicAuth(keyId, secret)).build();
    }

    String keyId() {
        if (keyId.isBlank() || secret.isBlank()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Checkout is not configured");
        }
        return keyId;
    }

    String create(long amount, String receipt) {
        keyId();
        try {
            var order = http.post().uri("/orders")
                    .body(Map.of("amount", amount, "currency", "INR", "receipt", receipt))
                    .retrieve().body(JsonNode.class);
            if (order != null && matches(order, amount) && receipt.equals(order.path("receipt").asString())
                    && order.path("id").asString("").matches("order_[a-zA-Z0-9]+")) {
                return order.path("id").asString();
            }
        } catch (RestClientException ignored) {
            // Never return provider response bodies or credentials to the caller.
        }
        throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Order creation could not be confirmed");
    }

    private static boolean matches(JsonNode data, long amount) {
        return data.path("amount").isIntegralNumber() && data.path("amount").asLong() == amount
                && "INR".equals(data.path("currency").asString(""));
    }

    boolean validSignature(String order, String payment, String signature) {
        keyId();
        return authentic(secret, (order + "|" + payment).getBytes(StandardCharsets.UTF_8), signature);
    }

    static boolean authentic(String secret, byte[] body, String signature) {
        if (secret.isBlank()) return false;
        if (signature == null || !signature.matches("[0-9a-fA-F]{64}")) return false;
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            byte[] expected = mac.doFinal(body);
            return MessageDigest.isEqual(expected, HexFormat.of().parseHex(signature));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("Cannot verify checkout", e);
        }
    }

    String findOrder(String receipt, long amount) {
        keyId();
        var response = http.get().uri("/orders?receipt={receipt}", receipt).retrieve().body(JsonNode.class);
        if (response == null) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Empty response from Razorpay");
        }
        for (JsonNode item : response.path("items")) {
            String id = item.path("id").asString("");
            if (receipt.equals(item.path("receipt").asString("")) && matches(item, amount)
                    && id.matches("order_[A-Za-z0-9]+")) return id;
        }
        return null;
    }

    String findCapture(String order) {
        keyId();
        var response = http.get().uri("/orders/{order}/payments", order).retrieve().body(JsonNode.class);
        if (response == null) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Empty response from Razorpay");
        }
        for (JsonNode item : response.path("items")) {
            String id = item.path("id").asString("");
            if ("captured".equals(item.path("status").asString("")) && id.matches("pay_[A-Za-z0-9]{1,64}")) return id;
        }
        return null;
    }

    void verifyCapture(String order, String payment, long amount) {
        keyId();
        JsonNode data;
        try {
            data = http.get().uri("/payments/{id}", payment).retrieve().body(JsonNode.class);
        } catch (RestClientException e) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Could not check capture");
        }
        requireCaptured(data, order, payment, amount);
    }

    static void requireCaptured(JsonNode data, String order, String payment, long amount) {
        if (data == null || !matches(data, amount) || !payment.equals(data.path("id").asString(""))
                || !order.equals(data.path("order_id").asString(""))
                || !"captured".equals(data.path("status").asString(""))
                || !data.path("captured").asBoolean(false) || data.path("amount_refunded").asLong(-1) != 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Matching capture not confirmed");
        }
    }
}
