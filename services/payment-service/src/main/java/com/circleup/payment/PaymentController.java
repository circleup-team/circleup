package com.circleup.payment;

import com.circleup.common.security.CurrentUser;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/payments")
class PaymentController {
    /** With an expense, pays the user's share of it; without one, the balance with the payee. */
    record OrderRequest(UUID groupId, UUID payeeId, UUID expenseId) {}
    record Verification(UUID paymentId, String razorpay_order_id, String razorpay_payment_id,
                        String razorpay_signature) {}

    private final CheckoutService checkout;

    PaymentController(CheckoutService checkout) {
        this.checkout = checkout;
    }

    @PostMapping("/orders")
    CheckoutService.Order create(@AuthenticationPrincipal CurrentUser user,
                                 @RequestHeader("Idempotency-Key") UUID key,
                                 @RequestBody OrderRequest request) {
        return checkout.create(user, key, request.groupId(), request.payeeId(), request.expenseId());
    }

    @PostMapping("/verify")
    CheckoutService.Receipt verify(@AuthenticationPrincipal CurrentUser user, @RequestBody Verification request) {
        return checkout.verify(user.userId(), request);
    }
}
