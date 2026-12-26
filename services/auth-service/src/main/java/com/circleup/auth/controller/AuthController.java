package com.circleup.auth.controller;

import com.circleup.auth.dto.AuthResponse;
import com.circleup.auth.dto.LoginRequest;
import com.circleup.auth.dto.LogoutRequest;
import com.circleup.auth.dto.LogoutResponse;
import com.circleup.auth.dto.PublicKeyResponse;
import com.circleup.auth.dto.RefreshTokenRequest;
import com.circleup.auth.dto.RegisterRequest;
import com.circleup.auth.dto.VerifiedUserDto;
import com.circleup.auth.service.AuthService;
import com.circleup.common.security.CurrentUser;
import com.circleup.common.security.GatewayHeaderFilter;
import jakarta.validation.Valid;
import java.util.Objects;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * REST endpoints for user registration, login, token refresh, logout, public verification key,
 * and APISIX forward-auth verification.
 */
@RestController
@RequestMapping("/api/v1/auth")
public class AuthController {

    private final AuthService authService;

    public AuthController(AuthService authService) {
        this.authService = Objects.requireNonNull(authService, "authService must not be null");
    }

    @PostMapping("/register")
    public ResponseEntity<AuthResponse> register(
            @Valid @RequestBody RegisterRequest request,
            @RequestHeader(value = HttpHeaders.USER_AGENT, required = false) String userAgent
    ) {
        return ResponseEntity.status(HttpStatus.CREATED).body(authService.register(request, userAgent));
    }

    @PostMapping("/login")
    public ResponseEntity<AuthResponse> login(
            @Valid @RequestBody LoginRequest request,
            @RequestHeader(value = HttpHeaders.USER_AGENT, required = false) String userAgent
    ) {
        return ResponseEntity.ok(authService.login(request, userAgent));
    }

    @PostMapping("/refresh")
    public ResponseEntity<AuthResponse> refresh(@Valid @RequestBody RefreshTokenRequest request) {
        return ResponseEntity.ok(authService.refresh(request));
    }

    @PostMapping("/logout")
    public ResponseEntity<LogoutResponse> logout(
            @AuthenticationPrincipal CurrentUser currentUser,
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorizationHeader,
            @RequestBody(required = false) LogoutRequest request
    ) {
        return ResponseEntity.ok(authService.logout(currentUser.userId(), authorizationHeader, request));
    }

    /**
     * Internal APISIX forward-auth endpoint: validates signature, expiry, Redis blacklist, and
     * account status, returning verified {@code X-User-*} headers on success.
     */
    @GetMapping("/verify")
    public ResponseEntity<Void> verify(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorizationHeader,
            @RequestHeader(value = "Sec-WebSocket-Protocol", required = false) String secWebSocketProtocol,
            @RequestHeader(value = "X-Forwarded-Uri", required = false) String forwardedUri
    ) {
        VerifiedUserDto verified = authService.verifyToken(authorizationHeader, secWebSocketProtocol, forwardedUri);
        ResponseEntity.BodyBuilder builder = ResponseEntity.ok()
                .header(GatewayHeaderFilter.HEADER_USER_ID, verified.userId().toString())
                .header(GatewayHeaderFilter.HEADER_USER_ROLE, verified.role())
                .header(GatewayHeaderFilter.HEADER_USER_REGION, verified.region());
        if (verified.orgId() != null && !verified.orgId().isBlank()) {
            builder.header(GatewayHeaderFilter.HEADER_USER_ORG, verified.orgId());
        }
        return builder.build();
    }

    @GetMapping("/public-key")
    public ResponseEntity<PublicKeyResponse> publicKey() {
        return ResponseEntity.ok(authService.getPublicKey());
    }
}
