package com.circleup.auth.rules;

import com.circleup.common.security.CurrentUser;
import jakarta.validation.Valid;
import java.util.Objects;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * REST endpoints for Auth Service admin rules management and authenticated effective rule lookup.
 */
@RestController
@RequestMapping("/api/v1")
public class AuthRulesController {

    private final AuthRuleService authRuleService;

    public AuthRulesController(AuthRuleService authRuleService) {
        this.authRuleService = Objects.requireNonNull(authRuleService, "authRuleService must not be null");
    }

    /**
     * Lists all Auth rule definitions (ADMIN only).
     */
    @GetMapping("/admin/auth/rules")
    @PreAuthorize("hasRole('ADMIN')")
    public AuthRulesListResponse listRules() {
        return authRuleService.listAllRules();
    }

    /**
     * Updates or creates Auth rules for a specific scope and scope identifier (ADMIN only).
     */
    @PutMapping("/admin/auth/rules/{scope}/{scopeId}")
    @PreAuthorize("hasRole('ADMIN')")
    public AuthRuleDto updateRule(
            @AuthenticationPrincipal CurrentUser currentUser,
            @PathVariable String scope,
            @PathVariable String scopeId,
            @Valid @RequestBody UpdateAuthRulesRequest request
    ) {
        return authRuleService.updateRule(currentUser.userId(), scope, scopeId, request);
    }

    /**
     * Returns the effective Auth rules for the currently authenticated caller's org and region.
     */
    @GetMapping("/auth/rules/effective")
    public EffectiveAuthRulesResponse getEffectiveRules(@AuthenticationPrincipal CurrentUser currentUser) {
        return authRuleService.getEffectiveRules(currentUser.orgId(), currentUser.region());
    }
}

