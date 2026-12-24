package com.circleup.payment;

import com.circleup.common.security.CurrentUser;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/v1")
class PaymentRulesController {
    enum Scope { GLOBAL, REGION, ORG }
    record Values(Boolean paymentsEnabled, Long maxAmountPaise) {}
    record ScopedRule(String scope, String scopeId, boolean paymentsEnabled, long maxAmountPaise) {}
    private final JdbcTemplate db;
    private final CheckoutService checkout;

    PaymentRulesController(JdbcTemplate db, CheckoutService checkout) {
        this.db = db;
        this.checkout = checkout;
    }

    @GetMapping("/payment/rules/effective")
    Values effective(@AuthenticationPrincipal CurrentUser user) {
        var rule = checkout.effective(user);
        return rule == null ? new Values(false, 0L) : new Values(rule.enabled(), rule.maximum());
    }

    @GetMapping("/admin/payment/rules")
    List<ScopedRule> list() {
        return db.query("""
                SELECT scope_type,scope_id,payments_enabled,max_amount_cents
                FROM rules ORDER BY scope_type,scope_id
                """, (r, i) -> new ScopedRule(r.getString(1), r.getString(2), r.getBoolean(3), r.getLong(4)));
    }

    @Transactional
    @PutMapping("/admin/payment/rules/{scope}/{scopeId}")
    public ScopedRule update(@AuthenticationPrincipal CurrentUser admin, @PathVariable Scope scope,
                             @PathVariable String scopeId, @RequestBody Values values) {
        if ((scope == Scope.GLOBAL && !"GLOBAL".equals(scopeId)) || scopeId.isBlank()
                || !scopeId.equals(scopeId.trim()) || scopeId.length() > 128
                || values.paymentsEnabled == null || values.maxAmountPaise == null || values.maxAmountPaise <= 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid payment rule");
        }
        db.update("""
                INSERT INTO rules(scope_type,scope_id,payments_enabled,max_amount_cents)
                VALUES (?,?,?,?) ON CONFLICT (scope_type,scope_id) DO UPDATE SET
                payments_enabled=EXCLUDED.payments_enabled, max_amount_cents=EXCLUDED.max_amount_cents, updated_at=now()
                """, scope.name(), scopeId, values.paymentsEnabled, values.maxAmountPaise);
        db.update("INSERT INTO audit_log(actor_id,action,resource_id) VALUES (?,?,?)",
                admin.userId(), "PAYMENT_RULE_UPDATED", scope + "/" + scopeId);
        return new ScopedRule(scope.name(), scopeId, values.paymentsEnabled, values.maxAmountPaise);
    }
}
