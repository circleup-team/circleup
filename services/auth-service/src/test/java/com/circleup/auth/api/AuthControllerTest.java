package com.circleup.auth.api;

import static org.hamcrest.Matchers.not;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.auth.config.AuthSecurityConfig;
import com.circleup.auth.controller.AuthController;
import com.circleup.auth.dto.AuthResponse;
import com.circleup.auth.dto.LogoutResponse;
import com.circleup.auth.dto.PublicKeyResponse;
import com.circleup.auth.dto.UserSummaryDto;
import com.circleup.auth.dto.VerifiedUserDto;
import com.circleup.auth.entity.UserRole;
import com.circleup.auth.entity.UserStatus;
import com.circleup.auth.exception.AccountBlockedException;
import com.circleup.auth.exception.AccountLockedException;
import com.circleup.auth.exception.AuthConflictException;
import com.circleup.auth.exception.AuthExceptionHandler;
import com.circleup.auth.exception.AuthRuleViolationException;
import com.circleup.auth.exception.AuthUnauthorizedException;
import com.circleup.auth.exception.SecurityApiErrorHandlers;
import com.circleup.auth.service.AuthService;
import com.circleup.common.security.CurrentUser;
import com.circleup.common.security.GatewayHeaderFilter;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.hamcrest.Matchers;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(AuthController.class)
@Import({AuthSecurityConfig.class, AuthExceptionHandler.class, SecurityApiErrorHandlers.class})
class AuthControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private AuthService authService;

    @Test
    void registersValidUserNeverExposesPasswordAndRejectsWeakPasswords() throws Exception {
        UUID userId = UUID.randomUUID();
        AuthResponse okResponse = new AuthResponse(
                "jwt.access.token",
                "raw-refresh-token",
                "Bearer",
                900L,
                new UserSummaryDto(
                        userId, "Alice", "alice@example.com", "+919876543210",
                        "in-south", null, UserRole.USER, UserStatus.ACTIVE, null, Instant.now()
                )
        );
        when(authService.register(any(), any())).thenReturn(okResponse);

        // Even if role=ADMIN is injected in body, controller/service creates USER and omits secrets (TC-AUTH-08).
        mockMvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "name":"Alice",
                                  "email":"alice@example.com",
                                  "phone":"+919876543210",
                                  "password":"Password1",
                                  "dateOfBirth":"2004-06-15",
                                  "region":"in-south",
                                  "role":"ADMIN"
                                }
                                """))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.accessToken").value("jwt.access.token"))
                .andExpect(jsonPath("$.user.role").value("USER"))
                .andExpect(jsonPath("$.user.passwordHash").doesNotExist())
                .andExpect(content().string(not(Matchers.containsString("passwordHash"))));

        // Invalid password (no number / too short) -> 400 ApiError.
        mockMvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "name":"Alice",
                                  "email":"alice@example.com",
                                  "phone":"+919876543210",
                                  "password":"short",
                                  "dateOfBirth":"2004-06-15",
                                  "region":"in-south"
                                }
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));
    }

    @Test
    void returnsExpectedStatusesForUnderageDuplicateBlockedAndPublicKey() throws Exception {
        when(authService.register(any(), any()))
                .thenThrow(new AuthRuleViolationException(
                        HttpStatus.valueOf(422), "AGE_NOT_ALLOWED", "User age 12 outside [13, 100]"
                ))
                .thenThrow(new AuthConflictException("DUPLICATE_EMAIL", "Email is already registered"));

        // TC-AUTH-01 -> 422
        mockMvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "name":"Kid",
                                  "email":"kid@example.com",
                                  "phone":"+919876543211",
                                  "password":"Password1",
                                  "dateOfBirth":"2014-01-01",
                                  "region":"in-south"
                                }
                                """))
                .andExpect(status().is(422))
                .andExpect(jsonPath("$.error").value("AGE_NOT_ALLOWED"));

        // TC-AUTH-02 -> 409
        mockMvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "name":"Dup",
                                  "email":"dup@example.com",
                                  "phone":"+919876543212",
                                  "password":"Password1",
                                  "dateOfBirth":"2000-01-01",
                                  "region":"in-south"
                                }
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.error").value("DUPLICATE_EMAIL"));

        // Blocked user login -> 403
        when(authService.login(any(), any())).thenThrow(new AccountBlockedException("ACCOUNT_BLOCKED", "Account is blocked"));
        mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"blocked@example.com\",\"password\":\"Password1\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.error").value("ACCOUNT_BLOCKED"));

        // Public key endpoint is open without authentication.
        when(authService.getPublicKey()).thenReturn(new PublicKeyResponse(
                "RS256", "kid-1", "-----BEGIN PUBLIC KEY-----\nABC\n-----END PUBLIC KEY-----",
                List.of(Map.of("kty", "RSA", "alg", "RS256", "kid", "kid-1"))
        ));
        mockMvc.perform(get("/api/v1/auth/public-key"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.algorithm").value("RS256"))
                .andExpect(jsonPath("$.keys[0].kty").value("RSA"));
    }

    @Test
    void protectsLogoutWithFailClosedGatewaySecurityAndAllowsAuthenticatedUser() throws Exception {
        mockMvc.perform(post("/api/v1/auth/logout"))
                .andExpect(status().isUnauthorized());

        mockMvc.perform(post("/api/v1/auth/logout")
                        .header(GatewayHeaderFilter.HEADER_USER_ID, UUID.randomUUID().toString())
                        .header(GatewayHeaderFilter.HEADER_USER_ROLE, "USER")
                        .header(GatewayHeaderFilter.HEADER_USER_REGION, "in-south"))
                .andExpect(status().isUnauthorized());

        UUID userId = UUID.randomUUID();
        var auth = new UsernamePasswordAuthenticationToken(
                new CurrentUser(userId, "USER", "in-south"),
                null,
                List.of(new SimpleGrantedAuthority("ROLE_USER"))
        );
        when(authService.logout(eq(userId), eq("Bearer access.jwt.token"), any()))
                .thenReturn(new LogoutResponse("Logged out", Instant.parse("2026-12-20T15:00:00Z")));

        mockMvc.perform(post("/api/v1/auth/logout")
                        .with(authentication(auth))
                        .header(HttpHeaders.AUTHORIZATION, "Bearer access.jwt.token")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"refreshToken\":\"some-refresh-token\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.message").value("Logged out"));
    }

    @Test
    void verifiesTokensReturnsIdentityHeadersAndReturns429WhenLoginLocked() throws Exception {
        UUID userId = UUID.randomUUID();
        when(authService.verifyToken("Bearer valid.org.jwt", null, null))
                .thenReturn(new VerifiedUserDto(userId, "USER", "in-south", "org-42"));
        when(authService.verifyToken("Bearer valid.noorg.jwt", null, null))
                .thenReturn(new VerifiedUserDto(userId, "ADMIN", "in-north", null));
        when(authService.verifyToken("Bearer revoked.jwt", null, null))
                .thenThrow(new AuthUnauthorizedException("TOKEN_REVOKED", "Access token has been revoked"));
        when(authService.verifyToken("Bearer blocked.jwt", null, null))
                .thenThrow(new AccountBlockedException("ACCOUNT_BLOCKED", "Account is blocked"));

        mockMvc.perform(get("/api/v1/auth/verify")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer valid.org.jwt"))
                .andExpect(status().isOk())
                .andExpect(header().string(GatewayHeaderFilter.HEADER_USER_ID, userId.toString()))
                .andExpect(header().string(GatewayHeaderFilter.HEADER_USER_ROLE, "USER"))
                .andExpect(header().string(GatewayHeaderFilter.HEADER_USER_REGION, "in-south"))
                .andExpect(header().string(GatewayHeaderFilter.HEADER_USER_ORG, "org-42"));

        mockMvc.perform(get("/api/v1/auth/verify")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer valid.noorg.jwt"))
                .andExpect(status().isOk())
                .andExpect(header().string(GatewayHeaderFilter.HEADER_USER_ID, userId.toString()))
                .andExpect(header().string(GatewayHeaderFilter.HEADER_USER_ROLE, "ADMIN"))
                .andExpect(header().string(GatewayHeaderFilter.HEADER_USER_REGION, "in-north"))
                .andExpect(header().doesNotExist(GatewayHeaderFilter.HEADER_USER_ORG));

        mockMvc.perform(get("/api/v1/auth/verify")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer revoked.jwt"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error").value("TOKEN_REVOKED"));

        mockMvc.perform(get("/api/v1/auth/verify")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer blocked.jwt"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.error").value("ACCOUNT_BLOCKED"));

        when(authService.login(any(), any()))
                .thenThrow(new AccountLockedException("ACCOUNT_LOCKED", "Account is locked for 15 minutes"));
        mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"locked@example.com\",\"password\":\"Wrong123\"}"))
                .andExpect(status().is(429))
                .andExpect(jsonPath("$.error").value("ACCOUNT_LOCKED"));
    }
}

