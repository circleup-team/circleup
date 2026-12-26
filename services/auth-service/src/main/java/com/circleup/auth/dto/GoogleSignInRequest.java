package com.circleup.auth.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/** Body of {@code POST /api/v1/auth/google}: the ID token ("credential") from Google Identity Services. */
public record GoogleSignInRequest(
        @NotBlank(message = "credential is required")
        @Size(max = 8192, message = "credential is too long")
        String credential
) {
}
