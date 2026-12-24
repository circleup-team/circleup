package com.circleup.payment;

import com.circleup.common.security.CurrentUser;
import com.circleup.payment.grpc.ExpenseClient;
import com.circleup.proto.expense.v1.GetPairBalanceRequest;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.UUID;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import static org.springframework.http.HttpStatus.*;

@RestController
class PaymentReminderController {
    record Request(UUID payerId) {}
    private final JdbcTemplate db;
    private final ExpenseClient expense;
    private final PayeeNotifier notifier;
    private final CheckoutService checkout;

    PaymentReminderController(JdbcTemplate db, ExpenseClient expense, PayeeNotifier notifier, CheckoutService checkout) {
        this.db = db;
        this.expense = expense;
        this.notifier = notifier;
        this.checkout = checkout;
    }

    @Transactional
    @ResponseStatus(NO_CONTENT)
    @PostMapping("/api/v1/groups/{groupId}/payments/request")
    public void request(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID groupId,
                        @RequestBody Request request) {
        UUID payer = request.payerId();
        UUID payee = user.userId();
        if (payer == null || payer.equals(payee)) throw new ResponseStatusException(BAD_REQUEST);
        var rule = checkout.effective(user);
        if (rule == null || !rule.enabled()) throw new ResponseStatusException(FORBIDDEN);
        try {
            // Expense verifies both memberships and the direction of the debt.
            var balance = expense.getPairBalance(GetPairBalanceRequest.newBuilder()
                    .setGroupId(groupId.toString()).setPayerId(payer.toString()).setPayeeId(payee.toString()).build());
            long amount = balance.getAmountCents();
            if (amount <= 0 || amount > rule.maximum() || !"INR".equals(balance.getCurrency())) {
                throw new ResponseStatusException(CONFLICT, "No eligible balance to request");
            }
            int updated = db.update("""
                    UPDATE payment_reminders SET requested_at=now()
                    WHERE group_id=? AND payer_id=? AND payee_id=? AND requested_at<=?
                    """, groupId, payer, payee, Timestamp.from(Instant.now().minusSeconds(3600)));
            if (updated == 0) {
                db.update("INSERT INTO payment_reminders(group_id,payer_id,payee_id,requested_at) VALUES (?,?,?,now())",
                        groupId, payer, payee);
            }
            if (!notifier.remind(payer, payee, groupId, amount)) throw new ResponseStatusException(SERVICE_UNAVAILABLE);
        } catch (DuplicateKeyException duplicate) {
            throw new ResponseStatusException(TOO_MANY_REQUESTS, "One reminder per hour for this balance");
        } catch (StatusRuntimeException e) {
            throw new ResponseStatusException(e.getStatus().getCode() == Status.Code.PERMISSION_DENIED
                    ? FORBIDDEN : SERVICE_UNAVAILABLE);
        }
    }
}
