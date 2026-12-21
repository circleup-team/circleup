package com.circleup.call.rules;

import com.circleup.common.security.CurrentUser;
import jakarta.validation.Valid;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * REST endpoints for the call rules. {@code SecurityConfigBase} limits {@code /api/v1/admin/**} to admins.
 */
@RestController
@RequestMapping("/api/v1")
public class CallRulesController {

    private final CallRuleService ruleService;

    public CallRulesController(CallRuleService ruleService) {
        this.ruleService = ruleService;
    }

    @GetMapping("/admin/call/rules")
    public CallRulesListResponse listRules() {
        return ruleService.listRules();
    }

    @PutMapping("/admin/call/rules/{scope}/{scopeId}")
    public CallRuleDto updateRules(
            @AuthenticationPrincipal CurrentUser admin,
            @PathVariable String scope,
            @PathVariable String scopeId,
            @Valid @RequestBody UpdateCallRulesRequest request
    ) {
        return ruleService.updateRules(admin.userId(), scope, scopeId, request);
    }

    @GetMapping("/call/rules/effective")
    public EffectiveCallRules getEffectiveRules(@AuthenticationPrincipal CurrentUser user) {
        return ruleService.getEffectiveRules(user.orgId(), user.region());
    }
}
