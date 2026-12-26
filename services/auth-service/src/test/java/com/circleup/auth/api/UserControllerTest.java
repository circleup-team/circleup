package com.circleup.auth.api;

import static org.hamcrest.Matchers.not;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.auth.config.AuthSecurityConfig;
import com.circleup.auth.controller.AdminUserController;
import com.circleup.auth.controller.UserController;
import com.circleup.auth.dto.MessageResponse;
import com.circleup.auth.dto.PagedResponse;
import com.circleup.auth.dto.PublicUserProfileDto;
import com.circleup.auth.dto.SessionDto;
import com.circleup.auth.dto.UserSummaryDto;
import com.circleup.auth.entity.UserRole;
import com.circleup.auth.entity.UserStatus;
import com.circleup.auth.exception.AuthExceptionHandler;
import com.circleup.auth.exception.AuthNotFoundException;
import com.circleup.auth.exception.SecurityApiErrorHandlers;
import com.circleup.auth.service.UserService;
import com.circleup.auth.service.UserSessionService;
import com.circleup.common.security.CurrentUser;
import com.circleup.common.security.GatewayHeaderFilter;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.hamcrest.Matchers;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest({UserController.class, AdminUserController.class})
@Import({AuthSecurityConfig.class, AuthExceptionHandler.class, SecurityApiErrorHandlers.class})
class UserControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private UserService userService;

    @MockitoBean
    private UserSessionService userSessions;

    @Test
    void rejectsUnauthenticatedAndSpoofedIdentityHeadersUnderFailClosed() throws Exception {
        mockMvc.perform(get("/api/v1/users/me"))
                .andExpect(status().isUnauthorized());

        mockMvc.perform(get("/api/v1/users/me")
                        .header(GatewayHeaderFilter.HEADER_USER_ID, UUID.randomUUID().toString())
                        .header(GatewayHeaderFilter.HEADER_USER_ROLE, "ADMIN")
                        .header(GatewayHeaderFilter.HEADER_USER_REGION, "in-south"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void supportsOwnProfileAndPasswordEndpointsWithoutReturningSecrets() throws Exception {
        UUID userId = UUID.fromString("11111111-1111-4111-8111-111111111111");
        UserSummaryDto summary = new UserSummaryDto(
                userId, "Alice", "alice@example.com", "+919876543210",
                "in-south", "org-1", UserRole.USER, UserStatus.ACTIVE,
                "https://cdn.example.com/a.png", Instant.parse("2026-12-22T09:00:00Z")
        );
        when(userService.getMyProfile(userId)).thenReturn(summary);
        when(userService.updateMyProfile(eq(userId), any())).thenReturn(summary);
        when(userService.changePassword(eq(userId), any(), any()))
                .thenReturn(new MessageResponse("Password changed successfully; please sign in again",
                        Instant.parse("2026-12-22T09:05:00Z")));

        var userAuth = authFor(userId, "USER");

        mockMvc.perform(get("/api/v1/users/me").with(userAuth))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(userId.toString()))
                .andExpect(content().string(not(Matchers.containsString("passwordHash"))));

        mockMvc.perform(put("/api/v1/users/me").with(userAuth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "name":"Alice",
                                  "email":"alice@example.com",
                                  "phone":"+919876543210",
                                  "role":"ADMIN",
                                  "dateOfBirth":"2001-01-01",
                                  "avatarUrl":"https://cdn.example.com/a.png"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.name").value("Alice"));

        mockMvc.perform(put("/api/v1/users/me/password").with(userAuth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"currentPassword\":\"OldPass1\",\"newPassword\":\"NewPass2\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.message").exists());
    }

    @Test
    void listsAndEndsTheCallersOwnSessions() throws Exception {
        UUID userId = UUID.fromString("11111111-1111-4111-8111-111111111111");
        UUID sessionId = UUID.fromString("33333333-3333-4333-8333-333333333333");
        when(userSessions.list(eq(userId), any())).thenReturn(List.of(new SessionDto(sessionId,
                "Phone browser", Instant.parse("2026-12-22T09:00:00Z"), Instant.parse("2026-12-22T09:05:00Z"), true)));
        doThrow(new AuthNotFoundException("Session not found")).when(userSessions).end(eq(userId), any());
        doNothing().when(userSessions).end(userId, sessionId);
        var userAuth = authFor(userId, "USER");

        mockMvc.perform(get("/api/v1/users/me/sessions")).andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/users/me/sessions").with(userAuth))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id").value(sessionId.toString()))
                .andExpect(jsonPath("$[0].current").value(true));
        mockMvc.perform(delete("/api/v1/users/me/sessions/" + sessionId).with(userAuth))
                .andExpect(status().is2xxSuccessful());
        mockMvc.perform(delete("/api/v1/users/me/sessions/" + UUID.randomUUID()).with(userAuth))
                .andExpect(status().isNotFound());
        mockMvc.perform(delete("/api/v1/users/me/sessions").with(userAuth))
                .andExpect(status().is2xxSuccessful());
        verify(userSessions).endOthers(eq(userId), any());
    }

    @Test
    void returnsMinimalPublicProfileSearchAndMaps404() throws Exception {
        UUID callerId = UUID.fromString("11111111-1111-4111-8111-111111111111");
        UUID targetId = UUID.fromString("22222222-2222-4222-8222-222222222222");
        PublicUserProfileDto pub = new PublicUserProfileDto(
                targetId, "Bob", null, "in-south", null, UserStatus.ACTIVE, Instant.parse("2026-12-22T08:00:00Z"));
        when(userService.getPublicProfile(targetId.toString())).thenReturn(pub);
        when(userService.searchUser("bob@example.com", null)).thenReturn(pub);
        when(userService.getPublicProfile("missing")).thenThrow(new AuthNotFoundException("User not found"));

        var userAuth = authFor(callerId, "USER");

        mockMvc.perform(get("/api/v1/users/" + targetId).with(userAuth))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(targetId.toString()))
                .andExpect(jsonPath("$.email").doesNotExist())
                .andExpect(jsonPath("$.phone").doesNotExist())
                .andExpect(jsonPath("$.dateOfBirth").doesNotExist());

        mockMvc.perform(get("/api/v1/users/search").param("email", "bob@example.com").with(userAuth))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.name").value("Bob"));

        mockMvc.perform(get("/api/v1/users/missing").with(userAuth))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error").value("USER_NOT_FOUND"));
    }

    @Test
    void enforcesAdminOnlyAuthorizationOnAdminUserEndpoints() throws Exception {
        UUID userId = UUID.fromString("11111111-1111-4111-8111-111111111111");
        UUID adminId = UUID.fromString("99999999-9999-4999-8999-999999999999");
        UserSummaryDto summary = new UserSummaryDto(
                userId, "Alice", "alice@example.com", "+919876543210",
                "in-south", null, UserRole.USER, UserStatus.BLOCKED, null, Instant.parse("2026-12-22T09:00:00Z")
        );
        when(userService.listUsers(null, 0, 20)).thenReturn(new PagedResponse<>(List.of(summary), 0, 20, 1L));
        when(userService.updateUserStatus(eq(adminId), eq(userId.toString()), any())).thenReturn(summary);
        when(userService.updateUserRole(eq(adminId), eq(userId.toString()), any())).thenReturn(summary);

        // TC-AUTH-06: USER denied on /api/v1/admin/users
        mockMvc.perform(get("/api/v1/admin/users").with(authFor(userId, "USER")))
                .andExpect(status().isForbidden());
        mockMvc.perform(patch("/api/v1/admin/users/" + userId + "/status").with(authFor(userId, "USER"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"BLOCKED\"}"))
                .andExpect(status().isForbidden());

        // ADMIN allowed
        mockMvc.perform(patch("/api/v1/admin/users/" + userId + "/role").with(authFor(userId, "USER"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"role\":\"ADMIN\"}"))
                .andExpect(status().isForbidden());

        mockMvc.perform(get("/api/v1/admin/users").with(authFor(adminId, "ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].id").value(userId.toString()))
                .andExpect(jsonPath("$.page").value(0))
                .andExpect(jsonPath("$.size").value(20))
                .andExpect(jsonPath("$.total").value(1));

        mockMvc.perform(patch("/api/v1/admin/users/" + userId + "/status").with(authFor(adminId, "ADMIN"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"BLOCKED\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("BLOCKED"));

        mockMvc.perform(patch("/api/v1/admin/users/" + userId + "/role").with(authFor(adminId, "ADMIN"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"role\":\"ADMIN\"}"))
                .andExpect(status().isOk());
    }

    private static org.springframework.test.web.servlet.request.RequestPostProcessor authFor(
            UUID userId,
            String role
    ) {
        CurrentUser principal = new CurrentUser(userId, role, "in-south", null);
        UsernamePasswordAuthenticationToken token = new UsernamePasswordAuthenticationToken(
                principal, null, List.of(new SimpleGrantedAuthority("ROLE_" + role)));
        return authentication(token);
    }
}
