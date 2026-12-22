package com.circleup.location.rules;

import com.circleup.common.security.CurrentUser;
import jakarta.validation.Valid;
import java.util.List;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
public class LocationRulesController {
    public record RulesList(List<LocationRuleDto> items) {}

    private final LocationRuleService service;

    public LocationRulesController(LocationRuleService service) {
        this.service = service;
    }

    @GetMapping("/admin/location/rules")
    @PreAuthorize("hasRole('ADMIN')")
    public RulesList list() {
        return new RulesList(service.listRules());
    }

    @PutMapping("/admin/location/rules/{scope}/{scopeId}")
    @PreAuthorize("hasRole('ADMIN')")
    public LocationRuleDto update(@AuthenticationPrincipal CurrentUser user, @PathVariable String scope,
                                  @PathVariable String scopeId, @Valid @RequestBody LocationRuleValues values) {
        return service.update(user.userId(), scope, scopeId, values);
    }

    @GetMapping("/location/rules/effective")
    public LocationRuleValues effective(@AuthenticationPrincipal CurrentUser user) {
        return service.effective(user.orgId(), user.region());
    }
}
