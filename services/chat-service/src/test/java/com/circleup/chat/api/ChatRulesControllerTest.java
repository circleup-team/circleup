package com.circleup.chat.api;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.chat.config.ChatSecurityConfig;
import com.circleup.chat.exception.SecurityErrorHandlers;
import com.circleup.chat.rules.ChatRuleDto;
import com.circleup.chat.rules.ChatRuleService;
import com.circleup.chat.rules.ChatRulesController;
import com.circleup.chat.rules.EffectiveChatRules;
import com.circleup.common.rules.RuleScope;
import com.circleup.common.security.CurrentUser;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(ChatRulesController.class)
@Import({ChatSecurityConfig.class, SecurityErrorHandlers.class})
class ChatRulesControllerTest {

    private static final UUID ADMIN_ID = UUID.randomUUID();
    private static final Authentication ADMIN = login(new CurrentUser(ADMIN_ID, "ADMIN", "IN-KL"));
    private static final Authentication USER = login(new CurrentUser(UUID.randomUUID(), "USER", "IN-KL", "org-1"));

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private ChatRuleService ruleService;

    @Test
    void anAdminTurnsChatOffForARegion() throws Exception {
        when(ruleService.updateRules(eq(ADMIN_ID), eq("REGION"), eq("IN-KL"), any())).thenReturn(new ChatRuleDto(
                UUID.randomUUID(), RuleScope.REGION, "IN-KL", false, null, null, ADMIN_ID,
                Instant.parse("2026-12-24T09:00:00Z")));

        mockMvc.perform(put("/api/v1/admin/chat/rules/REGION/IN-KL").with(authentication(ADMIN))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"chatEnabled\":false}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.scope").value("REGION"))
                .andExpect(jsonPath("$.chatEnabled").value(false))
                .andExpect(jsonPath("$.updatedBy").value(ADMIN_ID.toString()));
    }

    @Test
    void refusesRulesOutOfRange() throws Exception {
        for (String body : new String[]{"{\"maxMessageLength\":0}", "{\"maxMessageLength\":4001}",
                "{\"maxMessagesPerMinute\":0}", "{\"maxMessagesPerMinute\":601}"}) {
            mockMvc.perform(put("/api/v1/admin/chat/rules/GLOBAL/GLOBAL").with(authentication(ADMIN))
                            .contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(status().isBadRequest());
        }
        verifyNoInteractions(ruleService);
    }

    @Test
    void onlyAdminsSeeOrChangeTheRules() throws Exception {
        mockMvc.perform(get("/api/v1/admin/chat/rules").with(authentication(USER)))
                .andExpect(status().isForbidden());
        mockMvc.perform(put("/api/v1/admin/chat/rules/GLOBAL/GLOBAL").with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"chatEnabled\":false}"))
                .andExpect(status().isForbidden());
        verifyNoInteractions(ruleService);
    }

    @Test
    void aMemberReadsTheRulesThatApplyToThem() throws Exception {
        when(ruleService.getEffectiveRules("org-1", "IN-KL")).thenReturn(new EffectiveChatRules(true, 500, 10));

        mockMvc.perform(get("/api/v1/chat/rules/effective").with(authentication(USER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.chatEnabled").value(true))
                .andExpect(jsonPath("$.maxMessageLength").value(500))
                .andExpect(jsonPath("$.maxMessagesPerMinute").value(10));
    }

    private static Authentication login(CurrentUser user) {
        return new UsernamePasswordAuthenticationToken(
                user, null, List.of(new SimpleGrantedAuthority("ROLE_" + user.role())));
    }
}
