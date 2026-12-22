package com.circleup.events.rules;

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
 * REST endpoints for the event rules. {@code SecurityConfigBase} limits {@code /api/v1/admin/**} to admins.
 */
@RestController
@RequestMapping("/api/v1")
public class EventRulesController {

    private final EventRuleService ruleService;

    public EventRulesController(EventRuleService ruleService) {
        this.ruleService = ruleService;
    }

    @GetMapping("/admin/events/rules")
    public EventRulesListResponse listRules() {
        return ruleService.listRules();
    }

    @PutMapping("/admin/events/rules/{scope}/{scopeId}")
    public EventRuleDto updateRules(
            @AuthenticationPrincipal CurrentUser admin,
            @PathVariable String scope,
            @PathVariable String scopeId,
            @Valid @RequestBody UpdateEventRulesRequest request
    ) {
        return ruleService.updateRules(admin.userId(), scope, scopeId, request);
    }

    @GetMapping("/events/rules/effective")
    public EffectiveEventRules getEffectiveRules(@AuthenticationPrincipal CurrentUser user) {
        return ruleService.getEffectiveRules(user.orgId(), user.region());
    }
}
