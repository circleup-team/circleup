package com.circleup.auth.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Past;
import jakarta.validation.constraints.Size;
import java.time.LocalDate;

/**
 * Body of {@code POST /api/v1/auth/google/complete}: finishes a first-time Google sign-up with the
 * fields Google does not provide. Name and email come from the signed {@code signupToken}, never from here.
 */
public record GoogleCompleteRequest(
        @NotBlank(message = "signupToken is required")
        @Size(max = 4096, message = "signupToken is too long")
        String signupToken,

        @NotBlank(message = "phone is required")
        @Size(max = 32, message = "phone must not exceed 32 characters")
        String phone,

        @NotNull(message = "dateOfBirth is required")
        @Past(message = "dateOfBirth must be in the past")
        LocalDate dateOfBirth,

        @NotBlank(message = "region is required")
        @Size(max = 64, message = "region must not exceed 64 characters")
        String region,

        @Size(max = 128, message = "orgId must not exceed 128 characters")
        String orgId
) {
}
