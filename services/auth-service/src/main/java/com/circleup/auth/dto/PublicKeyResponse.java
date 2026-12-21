package com.circleup.auth.dto;

import java.util.List;
import java.util.Map;

/**
 * Public RSA verification key payload returned by {@code GET /api/v1/auth/public-key}.
 * Supports both PEM consumers (e.g. APISIX jwt-auth) and JWKS consumers ({@code keys}).
 */
public record PublicKeyResponse(
        String algorithm,
        String keyId,
        String publicKeyPem,
        List<Map<String, Object>> keys
) {

    public PublicKeyResponse {
        keys = keys == null ? List.of() : List.copyOf(keys);
    }
}

