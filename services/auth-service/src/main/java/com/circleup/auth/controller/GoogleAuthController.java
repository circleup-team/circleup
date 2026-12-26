package com.circleup.auth.controller;

import com.circleup.auth.dto.AuthResponse;
import com.circleup.auth.dto.GoogleCompleteRequest;
import com.circleup.auth.dto.GoogleSignInRequest;
import com.circleup.auth.dto.GoogleSignInResponse;
import com.circleup.auth.service.GoogleAuthService;
import jakarta.validation.Valid;
import java.util.Objects;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** "Continue with Google" endpoints. Both are public (no CircleUp token yet) and verify everything server-side. */
@RestController
@RequestMapping("/api/v1/auth/google")
public class GoogleAuthController {

    private final GoogleAuthService googleAuthService;

    public GoogleAuthController(GoogleAuthService googleAuthService) {
        this.googleAuthService = Objects.requireNonNull(googleAuthService, "googleAuthService must not be null");
    }

    @PostMapping
    public ResponseEntity<GoogleSignInResponse> signIn(
            @Valid @RequestBody GoogleSignInRequest request,
            @RequestHeader(value = HttpHeaders.USER_AGENT, required = false) String userAgent
    ) {
        return ResponseEntity.ok(googleAuthService.signIn(request.credential(), userAgent));
    }

    @PostMapping("/complete")
    public ResponseEntity<AuthResponse> complete(
            @Valid @RequestBody GoogleCompleteRequest request,
            @RequestHeader(value = HttpHeaders.USER_AGENT, required = false) String userAgent
    ) {
        return ResponseEntity.status(HttpStatus.CREATED).body(googleAuthService.complete(request, userAgent));
    }
}
