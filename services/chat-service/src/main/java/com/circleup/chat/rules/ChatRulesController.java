package com.circleup.chat.rules;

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
 * REST endpoints for the chat rules. {@code SecurityConfigBase} limits {@code /api/v1/admin/**} to admins.
 */
@RestController
@RequestMapping("/api/v1")
public class ChatRulesController {

    private final ChatRuleService ruleService;

    public ChatRulesController(ChatRuleService ruleService) {
        this.ruleService = ruleService;
    }

    @GetMapping("/admin/chat/rules")
    public ChatRulesListResponse listRules() {
        return ruleService.listRules();
    }

    @PutMapping("/admin/chat/rules/{scope}/{scopeId}")
    public ChatRuleDto updateRules(
            @AuthenticationPrincipal CurrentUser admin,
            @PathVariable String scope,
            @PathVariable String scopeId,
            @Valid @RequestBody UpdateChatRulesRequest request
    ) {
        return ruleService.updateRules(admin.userId(), scope, scopeId, request);
    }

    @GetMapping("/chat/rules/effective")
    public EffectiveChatRules getEffectiveRules(@AuthenticationPrincipal CurrentUser user) {
        return ruleService.getEffectiveRules(user.orgId(), user.region());
    }
}
