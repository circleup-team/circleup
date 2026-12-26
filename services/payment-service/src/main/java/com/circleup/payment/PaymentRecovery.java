package com.circleup.payment;

import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
class PaymentRecovery {
    private static final Logger log = LoggerFactory.getLogger(PaymentRecovery.class);
    private record Work(UUID id, UUID payer, String receipt, long amount, String order, String payment,
                        String status, Instant createdAt) {}
    private final JdbcTemplate db;
    private final RazorpayClient provider;
    private final CheckoutService checkout;

    PaymentRecovery(JdbcTemplate db, RazorpayClient provider, CheckoutService checkout) {
        this.db = db;
        this.provider = provider;
        this.checkout = checkout;
    }

    @Scheduled(initialDelayString = "${PAYMENT_CHECK_MS:60000}", fixedDelayString = "${PAYMENT_CHECK_MS:60000}")
    void check() {
        var due = db.query("""
                SELECT id,payer_id,receipt_number,amount_cents,razorpay_order_id,razorpay_payment_id,status,created_at
                FROM payments WHERE next_check_at<=now() AND updated_at<=? AND
                (status IN ('PENDING','CREATED') OR (status='PAID' AND notified_at IS NULL))
                ORDER BY next_check_at,id LIMIT 25
                """, (r, i) -> new Work(r.getObject(1, UUID.class), r.getObject(2, UUID.class),
                r.getString(3), r.getLong(4), r.getString(5), r.getString(6), r.getString(7),
                r.getTimestamp(8).toInstant()),
                Timestamp.from(Instant.now().minusSeconds(60)));
        for (Work work : due) {
            try {
                // Claim a short lease across replicas without holding a lock during provider lookup.
                if (db.update("UPDATE payments SET next_check_at=? WHERE id=? AND next_check_at<=now()",
                        Timestamp.from(Instant.now().plusSeconds(300)), work.id) == 0) continue;
                resume(work);
            } catch (RuntimeException ex) {
                log.warn("Payment {} remains due for retry ({})", work.id, ex.getClass().getSimpleName());
            }
        }
    }

    private void resume(Work work) {
        String order = work.order;
        if ("PENDING".equals(work.status) && order == null) {
            order = provider.findOrder(work.receipt, work.amount);
            if (order == null) {
                if (work.createdAt.isBefore(Instant.now().minus(15, ChronoUnit.MINUTES))) {
                    db.update("UPDATE payments SET status='EXPIRED', updated_at=now() WHERE id=? AND status='PENDING'",
                            work.id);
                }
                return;
            }
            if (db.update("""
                    UPDATE payments SET razorpay_order_id=?,status='CREATED',updated_at=now()
                    WHERE id=? AND status='PENDING' AND razorpay_order_id IS NULL
                    """, order, work.id) == 0) return;
        }
        String payment = work.payment != null ? work.payment : provider.findCapture(order);
        if (payment != null) {
            checkout.reconcile(work.payer, work.id, order, payment);
            return;
        }
        if ("CREATED".equals(work.status) && work.createdAt.isBefore(Instant.now().minus(24, ChronoUnit.HOURS))) {
            db.update("UPDATE payments SET status='EXPIRED', updated_at=now() WHERE id=? AND status='CREATED'",
                    work.id);
        }
    }
}
