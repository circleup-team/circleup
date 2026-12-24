package com.circleup.payment;

import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import static org.springframework.http.HttpStatus.*;

@RestController
class PaymentWebhookController {
    private record Owner(UUID id, UUID payer) {}
    private final String secret;
    private final ObjectMapper mapper;
    private final JdbcTemplate db;
    private final CheckoutService checkout;

    PaymentWebhookController(@Value("${RAZORPAY_WEBHOOK_SECRET:}") String secret, ObjectMapper mapper,
                             JdbcTemplate db, CheckoutService checkout) {
        this.secret = secret;
        this.mapper = mapper;
        this.db = db;
        this.checkout = checkout;
    }

    @PostMapping("/api/v1/payments/webhook")
    @ResponseStatus(NO_CONTENT)
    void receive(@RequestBody byte[] body, @RequestHeader("X-Razorpay-Signature") String signature,
                 @RequestHeader("X-Razorpay-Event-Id") String eventId) {
        if (secret.isBlank()) throw new ResponseStatusException(SERVICE_UNAVAILABLE);
        if (!RazorpayClient.authentic(secret, body, signature)) throw new ResponseStatusException(UNAUTHORIZED);
        if (eventId.isBlank() || eventId.length() > 128) throw new ResponseStatusException(BAD_REQUEST);
        JsonNode event;
        try {
            event = mapper.readTree(body);
        } catch (JacksonException invalid) {
            throw new ResponseStatusException(BAD_REQUEST);
        }
        String type = event.path("event").asString("");
        if (!"payment.captured".equals(type) && !"order.paid".equals(type)) return;
        var payment = event.path("payload").path("payment").path("entity");
        String order = payment.path("order_id").asString("");
        String providerId = payment.path("id").asString("");
        if (!order.matches("order_[A-Za-z0-9]{1,64}") || !providerId.matches("pay_[A-Za-z0-9]{1,64}")) {
            throw new ResponseStatusException(BAD_REQUEST);
        }
        var owners = db.query("SELECT id,payer_id FROM payments WHERE razorpay_order_id=?",
                (r, i) -> new Owner(r.getObject(1, UUID.class), r.getObject(2, UUID.class)), order);
        // Unrelated merchant orders are ignored. Pending local reservations are recovered by receipt.
        if (owners.isEmpty()) return;
        Owner owner = owners.getFirst();
        if (!db.queryForList("SELECT id FROM payment_events WHERE provider_event_id=?", eventId).isEmpty()) return;
        checkout.reconcile(owner.payer, owner.id, order, providerId);
        try {
            db.update("INSERT INTO payment_events(payment_id,provider_event_id,event_type) VALUES (?,?,?)",
                    owner.id, eventId, type);
        } catch (DuplicateKeyException concurrentDelivery) {
            // Another delivery completed the same event while the payment row was locked.
        }
    }
}
