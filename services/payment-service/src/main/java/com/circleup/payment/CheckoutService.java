package com.circleup.payment;

import com.circleup.common.security.CurrentUser;
import com.circleup.payment.grpc.ExpenseClient;
import com.circleup.proto.expense.v1.GetPairBalanceRequest;
import com.circleup.proto.expense.v1.RecordSettlementRequest;
import io.grpc.StatusRuntimeException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.Objects;
import java.util.UUID;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.client.RestClientException;
import org.springframework.web.server.ResponseStatusException;

import static org.springframework.http.HttpStatus.*;

@Service
class CheckoutService {
    record Order(UUID paymentId, String orderId, String keyId, long amountPaise, String currency, String status) {}
    record Receipt(UUID paymentId, String receiptNumber, String status, UUID settlementId, boolean notified) {}
    private record Payment(UUID id, UUID group, UUID payer, UUID payee, long amount, String receipt,
                           String order, String providerPayment, String status, UUID settlement, boolean notified,
                           UUID expense) {}
    record Rule(boolean enabled, long maximum) {}

    private final JdbcTemplate db;
    private final TransactionTemplate tx;
    private final ExpenseClient expense;
    private final RazorpayClient gateway;
    private final PayeeNotifier notifier;

    CheckoutService(JdbcTemplate db, TransactionTemplate tx, ExpenseClient expense,
                    RazorpayClient gateway, PayeeNotifier notifier) {
        this.db = db;
        this.tx = tx;
        this.expense = expense;
        this.gateway = gateway;
        this.notifier = notifier;
    }

    private static Payment read(ResultSet r, int index) throws SQLException {
        return new Payment(r.getObject("id", UUID.class), r.getObject("group_id", UUID.class),
                r.getObject("payer_id", UUID.class), r.getObject("payee_id", UUID.class),
                r.getLong("amount_cents"), r.getString("receipt_number"), r.getString("razorpay_order_id"),
                r.getString("razorpay_payment_id"), r.getString("status"), r.getObject("settlement_id", UUID.class),
                r.getTimestamp("notified_at") != null, r.getObject("expense_id", UUID.class));
    }

    private Payment existing(UUID payer, UUID key) {
        return db.query("SELECT * FROM payments WHERE payer_id=? AND idempotency_key=?",
                CheckoutService::read, payer, key).stream().findFirst().orElse(null);
    }

    private Order replay(Payment p, UUID group, UUID payee, UUID expenseId) {
        if (p == null || !p.group.equals(group) || !p.payee.equals(payee) || !Objects.equals(p.expense, expenseId)) {
            throw new ResponseStatusException(CONFLICT, "Key already used for another request");
        }
        if (!"CREATED".equals(p.status) && !"PAID".equals(p.status)) {
            throw new ResponseStatusException(CONFLICT, "Order unavailable or awaiting reconciliation");
        }
        return new Order(p.id, p.order, gateway.keyId(), p.amount, "INR", p.status);
    }

    Rule effective(CurrentUser user) {
        return db.query("""
                SELECT payments_enabled, max_amount_cents FROM rules
                WHERE (scope_type='ORG' AND scope_id=?) OR (scope_type='REGION' AND scope_id=?)
                   OR (scope_type='GLOBAL' AND scope_id='GLOBAL')
                ORDER BY CASE scope_type WHEN 'ORG' THEN 1 WHEN 'REGION' THEN 2 ELSE 3 END LIMIT 1
                """, (r, i) -> new Rule(r.getBoolean(1), r.getLong(2)), user.orgId(), user.region())
                .stream().findFirst().orElse(null);
    }

    private Payment openPair(UUID group, UUID payer, UUID payee) {
        return db.query("""
                SELECT * FROM payments WHERE group_id=? AND payer_id=? AND payee_id=? AND status IN ('PENDING','CREATED')
                ORDER BY created_at DESC LIMIT 1
                """, CheckoutService::read, group, payer, payee).stream().findFirst().orElse(null);
    }

    private Order resolveOpenPair(Payment open, long currentAmount, UUID expenseId, String keyId) {
        if ("PENDING".equals(open.status)) {
            throw new ResponseStatusException(CONFLICT, "Your order is still being prepared. Try again shortly.");
        }
        if ("CREATED".equals(open.status)) {
            String captured;
            try {
                captured = gateway.findCapture(open.order);
            } catch (RestClientException | ResponseStatusException ex) {
                throw new ResponseStatusException(SERVICE_UNAVAILABLE, "Could not check existing order");
            }
            if (captured != null) {
                reconcile(open.payer, open.id, open.order, captured);
                throw new ResponseStatusException(CONFLICT, "This payment was already received");
            }
            if (open.amount == currentAmount && Objects.equals(open.expense, expenseId)) {
                return new Order(open.id, open.order, keyId, open.amount, "INR", open.status);
            }
            db.update("UPDATE payments SET status='EXPIRED', updated_at=now() WHERE id=? AND status='CREATED'", open.id);
            return null;
        }
        throw new ResponseStatusException(CONFLICT, "Order unavailable or awaiting reconciliation");
    }

    Order create(CurrentUser user, UUID key, UUID group, UUID payee, UUID expenseId) {
        UUID payer = user.userId();
        if (group == null || payee == null || payer.equals(payee) || key == null) {
            throw new ResponseStatusException(BAD_REQUEST, "Group, distinct payee and request key required");
        }
        Payment prior = existing(payer, key);
        if (prior != null) return replay(prior, group, payee, expenseId);

        Rule rule = effective(user);
        if (rule == null || !rule.enabled) throw new ResponseStatusException(FORBIDDEN, "Payments disabled");
        String keyId = gateway.keyId();
        long amount;
        try {
            var balance = expense.getPairBalance(GetPairBalanceRequest.newBuilder().setGroupId(group.toString())
                    .setPayerId(payer.toString()).setPayeeId(payee.toString()).setExpenseId(text(expenseId)).build());
            amount = balance.getAmountCents();
            if (!"INR".equals(balance.getCurrency()) || amount <= 0 || amount > rule.maximum) {
                throw new ResponseStatusException(CONFLICT, "Balance is not eligible for payment");
            }
        } catch (StatusRuntimeException ex) {
            if (ex.getStatus().getCode() == io.grpc.Status.Code.PERMISSION_DENIED) {
                throw new ResponseStatusException(FORBIDDEN, "Group membership required");
            }
            throw new ResponseStatusException(SERVICE_UNAVAILABLE, "Balance unavailable");
        }

        Payment open = openPair(group, payer, payee);
        if (open != null) {
            Order reused = resolveOpenPair(open, amount, expenseId, keyId);
            if (reused != null) return reused;
        }

        // Commit the unique reservation before calling Razorpay. A timeout must not create a second order.
        UUID id = UUID.randomUUID();
        String receipt = "CU" + id.toString().replace("-", "");
        try {
            db.update("""
                    INSERT INTO payments(id,group_id,payer_id,payee_id,amount_cents,idempotency_key,receipt_number,expense_id)
                    VALUES (?,?,?,?,?,?,?,?)
                    """, id, group, payer, payee, amount, key, receipt, expenseId);
        } catch (DuplicateKeyException race) {
            Payment byKey = existing(payer, key);
            if (byKey != null) return replay(byKey, group, payee, expenseId);
            Payment byPair = openPair(group, payer, payee);
            if (byPair != null) {
                Order reused = resolveOpenPair(byPair, amount, expenseId, keyId);
                if (reused != null) return reused;
            }
            throw new ResponseStatusException(CONFLICT, "Order already exists for this payment");
        }
        String order = gateway.create(amount, receipt);
        int updated = tx.execute(status -> {
            int count = db.update("UPDATE payments SET razorpay_order_id=?, status='CREATED', updated_at=now() WHERE id=? AND status='PENDING'", order, id);
            if (count == 1) event(id, "ORDER_CREATED");
            return count;
        });
        if (updated != 1) {
            throw new ResponseStatusException(CONFLICT, "Order state changed before confirmation");
        }
        return new Order(id, order, keyId, amount, "INR", "CREATED");
    }

    /** Protobuf has no null; empty means no expense. */
    private static String text(UUID id) {
        return id == null ? "" : id.toString();
    }

    private void event(UUID id, String type) {
        db.update("INSERT INTO payment_events(payment_id,event_type) VALUES (?,?)", id, type);
    }

    private Payment lock(UUID payer, UUID id) {
        return db.query("SELECT * FROM payments WHERE id=? AND payer_id=? FOR UPDATE",
                CheckoutService::read, id, payer).stream().findFirst()
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "Payment not found"));
    }

    Receipt verify(UUID payer, PaymentController.Verification v) {
        String providerId = v.razorpay_payment_id();
        if (v.paymentId() == null || providerId == null || !providerId.matches("pay_[a-zA-Z0-9]{1,64}")) {
            throw new ResponseStatusException(BAD_REQUEST, "Invalid payment reference");
        }
        // Persist capture before separate retryable settlement and notification stages.
        tx.executeWithoutResult(status -> {
            Payment p = lock(payer, v.paymentId());
            if (p.order == null || !p.order.equals(v.razorpay_order_id())
                    || !gateway.validSignature(p.order, providerId, v.razorpay_signature())) {
                throw new ResponseStatusException(BAD_REQUEST, "Invalid checkout signature or order");
            }
            capture(p, providerId);
        });
        return deliver(payer, v.paymentId());
    }

    private void capture(Payment p, String providerId) {
        if ("PAID".equals(p.status) && providerId.equals(p.providerPayment)) return;
        if (!"CREATED".equals(p.status) && !"EXPIRED".equals(p.status)) {
            throw new ResponseStatusException(CONFLICT, "Order no longer payable");
        }
        gateway.verifyCapture(p.order, providerId, p.amount);
        db.update("""
                UPDATE payments SET status='PAID', razorpay_payment_id=?, paid_at=now(), updated_at=now()
                WHERE id=?
                """, providerId, p.id);
        event(p.id, "PAID");
    }

    // Only the signed webhook and server-side polling path can enter here.
    void reconcile(UUID payer, UUID id, String order, String providerId) {
        tx.executeWithoutResult(status -> {
            Payment p = lock(payer, id);
            if (!order.equals(p.order)) throw new ResponseStatusException(CONFLICT, "Order mismatch");
            capture(p, providerId);
        });
        deliver(payer, id);
    }

    private Receipt deliver(UUID payer, UUID id) {

        try {
            tx.executeWithoutResult(status -> {
                Payment p = lock(payer, id);
                if (p.settlement != null) return;
                var result = expense.recordSettlement(RecordSettlementRequest.newBuilder()
                        .setGroupId(p.group.toString()).setPayerId(p.payer.toString()).setPayeeId(p.payee.toString())
                        .setAmountCents(p.amount).setPaymentId(p.id.toString()).setExpenseId(text(p.expense)).build());
                db.update("UPDATE payments SET settlement_id=?, updated_at=now() WHERE id=?",
                        UUID.fromString(result.getSettlementId()), p.id);
                event(p.id, "SETTLED");
            });
            return tx.execute(status -> {
                Payment p = lock(payer, id);
                if (!p.notified) {
                    if (!notifier.send(p.payee, p.id, p.group, p.amount)) throw pending();
                    db.update("UPDATE payments SET notified_at=now(), updated_at=now() WHERE id=?", p.id);
                    event(p.id, "PAYEE_NOTIFIED");
                }
                return new Receipt(p.id, p.receipt, p.status, p.settlement, true);
            });
        } catch (StatusRuntimeException unavailable) {
            throw pending();
        }
    }

    private static ResponseStatusException pending() {
        return new ResponseStatusException(SERVICE_UNAVAILABLE, "Payment captured. Retry verification only.");
    }
}
