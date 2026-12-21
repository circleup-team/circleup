package com.circleup.group.rules;

import com.circleup.common.rules.RuleScope;
import com.circleup.common.rules.RuleSet;
import com.circleup.common.security.CurrentUser;
import jakarta.validation.Valid;
import java.util.Locale;
import java.util.Objects;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * REST endpoints for managing scoped rules and querying effective resolved rules.
 */
@RestController
public class AdminRulesController {

    private final RulesService rulesService;

    public AdminRulesController(RulesService rulesService) {
        this.rulesService = Objects.requireNonNull(rulesService, "rulesService must not be null");
    }

    /**
     * Fetches stored rules for a specific scope and optional scope identifier.
     */
    @GetMapping("/api/admin/rules")
    public RuleResponse getRules(
            @RequestParam String scope,
            @RequestParam(required = false) String scopeId
    ) {
        RuleScope parsedScope = parseScope(scope);
        return rulesService.getRules(parsedScope, scopeId);
    }

    /**
     * Updates or creates rules for a scope, invalidates impacted cache keys, and records an audit entry.
     */
    @PutMapping("/api/admin/rules")
    public RuleResponse updateRules(
            @Valid @RequestBody UpdateRulesRequest request,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        UUID actorId = currentUser != null ? currentUser.userId() : request.actorId();
        if (actorId == null) {
            throw new IllegalArgumentException("Authenticated actorId is required");
        }
        return rulesService.updateRules(request.scope(), request.scopeId(), request.rules(), actorId);
    }

    /**
     * Resolves effective rules for an organization and/or region using {@code org > region > global}.
     */
    @GetMapping("/api/rules/effective")
    public RuleSet getEffectiveRules(
            @RequestParam(required = false) String orgId,
            @RequestParam(required = false) String regionId
    ) {
        return rulesService.getEffectiveRules(orgId, regionId);
    }

    private static RuleScope parseScope(String rawScope) {
        if (rawScope == null || rawScope.isBlank()) {
            throw new IllegalArgumentException("scope must not be blank");
        }
        try {
            return RuleScope.valueOf(rawScope.trim().toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException(
                    "Invalid scope '" + rawScope + "'. Expected one of: GLOBAL, REGION, ORG"
            );
        }
    }
}
