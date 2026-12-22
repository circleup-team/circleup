package com.circleup.auth.dto;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/**
 * Self-service profile update payload for {@code PUT /api/v1/users/me}.
 *
 * <p>Intentionally excludes privileged and immutable fields ({@code id}, {@code dateOfBirth},
 * {@code role}, {@code status}, {@code region}, and {@code orgId}).
 */
public record UpdateProfileRequest(
        @NotBlank(message = "name is required")
        @Size(max = 120, message = "name must not exceed 120 characters")
        String name,

        @NotBlank(message = "email is required")
        @Email(message = "email must be valid")
        @Size(max = 255, message = "email must not exceed 255 characters")
        @jakarta.validation.constraints.Pattern(regexp = "^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", message = "Invalid email")
        String email,

        @NotBlank(message = "phone is required")
        @Size(max = 32, message = "phone must not exceed 32 characters")
        @jakarta.validation.constraints.Pattern(regexp = "^(?=(?:[^0-9]*[0-9]){6,15}[^0-9]*$)\\+?[0-9][0-9\\- ()]{5,31}$", message = "Invalid phone")
        String phone,

        @Size(max = 512, message = "avatarUrl must not exceed 512 characters")
        String avatarUrl
) {
}
