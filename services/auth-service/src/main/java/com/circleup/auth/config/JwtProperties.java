package com.circleup.auth.config;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Configuration properties for Auth Service RS256 JWT issuance and refresh-token lifetimes.
 */
@ConfigurationProperties(prefix = "circleup.auth.jwt")
public record JwtProperties(
        String keyId,
        String privateKeyPem,
        String publicKeyPem,
        String privateKeyPath,
        String publicKeyPath,
        Duration accessTokenTtl,
        Duration refreshTokenTtl,
        boolean allowEphemeralKeyGeneration
) {

    public JwtProperties {
        keyId = (keyId == null || keyId.isBlank()) ? "circleup-auth-rs256" : keyId.trim();
        accessTokenTtl = accessTokenTtl == null ? Duration.ofMinutes(15) : accessTokenTtl;
        refreshTokenTtl = refreshTokenTtl == null ? Duration.ofDays(7) : refreshTokenTtl;
        if (accessTokenTtl.isZero() || accessTokenTtl.isNegative()) {
            throw new IllegalArgumentException("accessTokenTtl must be positive");
        }
        if (refreshTokenTtl.isZero() || refreshTokenTtl.isNegative()) {
            throw new IllegalArgumentException("refreshTokenTtl must be positive");
        }
    }

    @Override
    public String toString() {
        return "JwtProperties["
                + "keyId=" + keyId
                + ", privateKeyPem=" + (privateKeyPem != null && !privateKeyPem.isBlank() ? "[REDACTED]" : "<unset>")
                + ", publicKeyPem=" + (publicKeyPem != null && !publicKeyPem.isBlank() ? "<configured>" : "<unset>")
                + ", privateKeyPath=" + privateKeyPath
                + ", publicKeyPath=" + publicKeyPath
                + ", accessTokenTtl=" + accessTokenTtl
                + ", refreshTokenTtl=" + refreshTokenTtl
                + ", allowEphemeralKeyGeneration=" + allowEphemeralKeyGeneration
                + ']';
    }
}
