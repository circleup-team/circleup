package com.circleup.auth.service;

import com.circleup.auth.config.JwtProperties;
import com.circleup.auth.config.KeyConfig.PublicJwtKeyMaterial;
import com.circleup.auth.dto.PublicKeyResponse;
import com.circleup.auth.entity.UserEntity;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.springframework.security.oauth2.jose.jws.SignatureAlgorithm;
import org.springframework.security.oauth2.jwt.JwsHeader;
import org.springframework.security.oauth2.jwt.JwtClaimsSet;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.JwtEncoderParameters;
import org.springframework.stereotype.Service;

/**
 * Issues RS256 access tokens, cryptographically secure refresh tokens + SHA-256 hashes,
 * and public-key verification metadata.
 */
@Service
public class TokenService {

    /** Claim with the ID of the sign-in (user_sessions) a token was issued to. */
    public static final String CLAIM_SESSION = "sid";

    private static final int REFRESH_TOKEN_BYTE_LENGTH = 32;

    private final JwtEncoder jwtEncoder;
    private final JwtProperties jwtProperties;
    private final PublicJwtKeyMaterial publicKeyMaterial;
    private final SecureRandom secureRandom;

    public TokenService(
            JwtEncoder jwtEncoder,
            JwtProperties jwtProperties,
            PublicJwtKeyMaterial publicKeyMaterial,
            SecureRandom secureRandom
    ) {
        this.jwtEncoder = Objects.requireNonNull(jwtEncoder, "jwtEncoder must not be null");
        this.jwtProperties = Objects.requireNonNull(jwtProperties, "jwtProperties must not be null");
        this.publicKeyMaterial = Objects.requireNonNull(publicKeyMaterial, "publicKeyMaterial must not be null");
        this.secureRandom = Objects.requireNonNull(secureRandom, "secureRandom must not be null");
    }

    /**
     * Issues a 15-minute RS256 JWT carrying {@code sub}, {@code role}, {@code region},
     * optional {@code orgId}, {@code jti}, {@code iat}, and {@code exp}.
     */
    public String issueAccessToken(UserEntity user, Instant issuedAt) {
        return issueAccessToken(user, issuedAt, null);
    }

    /** @param sessionId the sign-in the token belongs to, so signing that device out ends it */
    public String issueAccessToken(UserEntity user, Instant issuedAt, UUID sessionId) {
        Objects.requireNonNull(user, "user must not be null");
        Objects.requireNonNull(issuedAt, "issuedAt must not be null");

        Instant expiresAt = issuedAt.plus(jwtProperties.accessTokenTtl());
        JwtClaimsSet.Builder claims = JwtClaimsSet.builder()
                .subject(user.getId().toString())
                .id(UUID.randomUUID().toString())
                .issuedAt(issuedAt)
                .expiresAt(expiresAt)
                .claim("role", user.getRole().name())
                .claim("region", user.getRegion());

        if (sessionId != null) {
            claims.claim(CLAIM_SESSION, sessionId.toString());
        }
        // JWT iat has second precision. Bind new sessions to the exact persisted revocation epoch.
        if (user.getTokensValidAfter() != null) {
            claims.claim("sessionEpoch", user.getTokensValidAfter().toString());
        }
        if (user.getOrgId() != null && !user.getOrgId().isBlank()) {
            claims.claim("orgId", user.getOrgId());
        }

        JwsHeader header = JwsHeader.with(SignatureAlgorithm.RS256)
                .keyId(jwtProperties.keyId())
                .build();

        return jwtEncoder.encode(JwtEncoderParameters.from(header, claims.build())).getTokenValue();
    }

    /**
     * Generates a cryptographically random URL-safe refresh token (256-bit entropy).
     */
    public String generateRefreshToken() {
        byte[] bytes = new byte[REFRESH_TOKEN_BYTE_LENGTH];
        secureRandom.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    /**
     * Computes a deterministic SHA-256 hex digest for storing and querying refresh tokens safely.
     */
    public String hashRefreshToken(String rawRefreshToken) {
        if (rawRefreshToken == null || rawRefreshToken.isBlank()) {
            throw new IllegalArgumentException("refreshToken must not be blank");
        }
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hashed = digest.digest(rawRefreshToken.trim().getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(hashed);
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 MessageDigest unavailable", ex);
        }
    }

    public PublicKeyResponse getPublicKey() {
        return new PublicKeyResponse(
                publicKeyMaterial.algorithm(),
                publicKeyMaterial.keyId(),
                publicKeyMaterial.publicKeyPem(),
                List.of(publicKeyMaterial.publicJwk())
        );
    }

    public long getAccessTokenExpiresInSeconds() {
        return jwtProperties.accessTokenTtl().toSeconds();
    }

    public Duration getRefreshTokenTtl() {
        return jwtProperties.refreshTokenTtl();
    }
}

