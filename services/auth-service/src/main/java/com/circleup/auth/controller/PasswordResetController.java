package com.circleup.auth.controller;

import com.circleup.auth.dto.ForgotPasswordRequest;
import com.circleup.auth.dto.MessageResponse;
import com.circleup.auth.dto.ResetPasswordRequest;
import com.circleup.auth.service.PasswordResetService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.util.Objects;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Public "Forgot password" endpoints; the caller is signed out, so the gateway does no forward-auth.
 */
@RestController
@RequestMapping("/api/v1/auth/password")
public class PasswordResetController {

    /** Addresses of our own proxies (Docker network, Caddy, APISIX) and of a laptop's local network. */
    private static final Pattern PRIVATE_IP = Pattern.compile(
            "(?i)(10|127)\\..*|192\\.168\\..*|172\\.(1[6-9]|2\\d|3[01])\\..*|::1|f[cd][0-9a-f]{2}:.*|::ffff:.*");

    private final PasswordResetService passwordResetService;

    public PasswordResetController(PasswordResetService passwordResetService) {
        this.passwordResetService = Objects.requireNonNull(
                passwordResetService, "passwordResetService must not be null");
    }

    @PostMapping("/forgot")
    public ResponseEntity<MessageResponse> forgot(
            @Valid @RequestBody ForgotPasswordRequest request,
            HttpServletRequest http
    ) {
        return ResponseEntity.status(HttpStatus.ACCEPTED)
                .body(passwordResetService.requestReset(request.email(), clientIp(http)));
    }

    @PostMapping("/reset")
    public ResponseEntity<MessageResponse> reset(@Valid @RequestBody ResetPasswordRequest request) {
        return ResponseEntity.ok(passwordResetService.resetPassword(request));
    }

    /**
     * Each proxy adds the address it was called from at the end of {@code X-Forwarded-For}, and a
     * caller can write anything at the start. So the client is the last address that is not one of
     * our own proxies, or simply the last one on a local network.
     */
    static String clientIp(HttpServletRequest http) {
        String forwarded = String.join(",", java.util.Collections.list(http.getHeaders("X-Forwarded-For")));
        String[] hops = forwarded.split(",");
        for (int i = hops.length - 1; i >= 0; i--) {
            String hop = hops[i].trim();
            if (!hop.isEmpty() && !PRIVATE_IP.matcher(hop).matches()) {
                return shorten(hop);
            }
        }
        String last = hops[hops.length - 1].trim();
        return shorten(last.isEmpty() ? http.getRemoteAddr() : last);
    }

    private static String shorten(String address) {
        return address.length() > 64 ? address.substring(0, 64) : address;
    }
}
