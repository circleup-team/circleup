package com.circleup.auth.dto;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Past;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.LocalDate;

/**
 * Request body for {@code POST /api/v1/auth/register}.
 * Intentionally excludes role and status so clients cannot escalate privileges.
 */
public record RegisterRequest(
        @NotBlank(message = "name is required")
        @Size(max = 120, message = "name must not exceed 120 characters")
        String name,

        @NotBlank(message = "email is required")
        @Email(message = "email must be valid")
        @Size(max = 255, message = "email must not exceed 255 characters")
        String email,

        @NotBlank(message = "phone is required")
        @Size(max = 32, message = "phone must not exceed 32 characters")
        String phone,

        @NotBlank(message = "password is required")
        @Size(min = 8, max = 128, message = "password must be between 8 and 128 characters")
        @Pattern(regexp = ".*\\d.*", message = "password must contain at least one number")
        String password,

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

