package com.circleup.group.blocks;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.common.error.GlobalExceptionHandler;
import com.circleup.common.security.CurrentUser;
import com.circleup.group.group.GroupRequestExceptionHandler;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.method.annotation.AuthenticationPrincipalArgumentResolver;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class UserBlockControllerTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-25T15:00:00Z");

    @AfterEach
    void clearSecurity() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void authenticatedUserCanBlockCheckListAndUnblockAndAnonymousGets401() throws Exception {
        UserBlockService blockService = mock(UserBlockService.class);
        MockMvc mockMvc = buildMvc(blockService, true);

        mockMvc.perform(get("/api/v1/blocks")).andExpect(status().isUnauthorized());

        UUID actor = UUID.randomUUID();
        UUID target = UUID.randomUUID();
        authenticate(actor);

        when(blockService.blockUser(actor, target)).thenReturn(true).thenReturn(false);
        mockMvc.perform(post("/api/v1/blocks/{id}", target))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.blockedByMe").value(true));
        mockMvc.perform(post("/api/v1/blocks/{id}", target))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.blockedByMe").value(true));

        when(blockService.isBlockedBy(actor, target)).thenReturn(true);
        mockMvc.perform(get("/api/v1/blocks/{id}/status", target))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.blockedByMe").value(true));

        when(blockService.listBlockedUsers(actor)).thenReturn(List.of(
                new BlockedUserResponse(target, "Ravi Kumar", FIXED_NOW, null)
        ));
        mockMvc.perform(get("/api/v1/blocks"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].userId").value(target.toString()))
                .andExpect(jsonPath("$[0].displayName").value("Ravi Kumar"));

        mockMvc.perform(delete("/api/v1/blocks/{id}", target))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.blockedByMe").value(false));
        verify(blockService).unblockUser(actor, target);

        mockMvc.perform(post("/api/v1/blocks/{id}", "not-a-uuid"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));
    }

    @Test
    void selfBlockReturns400AndDisabledFlagReturns404() throws Exception {
        UserBlockService blockService = mock(UserBlockService.class);
        UUID actor = UUID.randomUUID();
        authenticate(actor);

        when(blockService.blockUser(actor, actor)).thenThrow(new IllegalArgumentException("You cannot block yourself"));
        buildMvc(blockService, true)
                .perform(post("/api/v1/blocks/{id}", actor))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("You cannot block yourself"));

        UserBlockService unused = mock(UserBlockService.class);
        MockMvc disabledMvc = buildMvc(unused, false);
        disabledMvc.perform(get("/api/v1/blocks")).andExpect(status().isNotFound());
        disabledMvc.perform(post("/api/v1/blocks/{id}", UUID.randomUUID())).andExpect(status().isNotFound());
        verifyNoInteractions(unused);
    }

    private static MockMvc buildMvc(UserBlockService blockService, boolean enabled) {
        Clock clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        return MockMvcBuilders.standaloneSetup(new UserBlockController(blockService, enabled))
                .setControllerAdvice(new GroupRequestExceptionHandler(clock), new GlobalExceptionHandler(clock))
                .setCustomArgumentResolvers(new AuthenticationPrincipalArgumentResolver())
                .build();
    }

    private static void authenticate(UUID userId) {
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken(
                        new CurrentUser(userId, "USER", "IN-KL"),
                        null,
                        List.of(new SimpleGrantedAuthority("ROLE_USER"))
                )
        );
    }
}
