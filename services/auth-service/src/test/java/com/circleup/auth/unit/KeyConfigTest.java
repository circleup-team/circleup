package com.circleup.auth.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.circleup.auth.config.JwtProperties;
import com.circleup.auth.config.KeyConfig;
import com.circleup.auth.entity.UserEntity;
import com.circleup.auth.entity.UserRole;
import com.circleup.auth.entity.UserStatus;
import com.circleup.auth.service.TokenService;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;

class KeyConfigTest {

    @Test
    void rejectsMissingPrivateKeyWhenEphemeralGenerationIsDisabled() {
        JwtProperties properties = new JwtProperties(
                "test-kid", null, null, null, null,
                Duration.ofMinutes(15), Duration.ofDays(7), false
        );

        KeyConfig keyConfig = new KeyConfig();
        assertThatThrownBy(() -> keyConfig.rsaSigningJwk(properties))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("RSA private key is required");
    }

    @Test
    void loadsConfiguredPkcs8KeyPairFromFilesAndVerifiesRs256JwtClaims(@TempDir Path tempDir) throws Exception {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        KeyPair pair = generator.generateKeyPair();

        Path privatePath = tempDir.resolve("jwt.key");
        Path publicPath = tempDir.resolve("jwt.pub");
        Files.writeString(privatePath, toPem("PRIVATE KEY", pair.getPrivate().getEncoded()));
        Files.writeString(publicPath, toPem("PUBLIC KEY", pair.getPublic().getEncoded()));

        JwtProperties properties = new JwtProperties(
                "kid-2026", null, null, privatePath.toString(), publicPath.toString(),
                Duration.ofMinutes(15), Duration.ofDays(7), false
        );

        KeyConfig keyConfig = new KeyConfig();
        var rsaJwk = keyConfig.rsaSigningJwk(properties);
        var encoder = keyConfig.jwtEncoder(rsaJwk);
        JwtDecoder decoder = keyConfig.jwtDecoder(rsaJwk);
        var publicMaterial = keyConfig.publicJwtKeyMaterial(rsaJwk, properties);

        TokenService tokenService = new TokenService(encoder, properties, publicMaterial, new SecureRandom());

        Instant issuedAt = Instant.now().truncatedTo(ChronoUnit.SECONDS);
        UUID userId = UUID.randomUUID();
        UserEntity user = new UserEntity();
        user.setId(userId);
        user.setRole(UserRole.USER);
        user.setStatus(UserStatus.ACTIVE);
        user.setRegion("in-south");
        user.setOrgId("org-42");

        String jwtToken = tokenService.issueAccessToken(user, issuedAt);
        Jwt decoded = decoder.decode(jwtToken);

        assertThat(decoded.getHeaders()).containsEntry("alg", "RS256").containsEntry("kid", "kid-2026");
        assertThat(decoded.getSubject()).isEqualTo(userId.toString());
        assertThat(decoded.getClaimAsString("role")).isEqualTo("USER");
        assertThat(decoded.getClaimAsString("region")).isEqualTo("in-south");
        assertThat(decoded.getClaimAsString("orgId")).isEqualTo("org-42");
        assertThat(UUID.fromString(decoded.getId())).isNotNull();
        assertThat(decoded.getExpiresAt()).isEqualTo(issuedAt.plus(Duration.ofMinutes(15)));

        // Absent orgId must omit orgId claim rather than emitting null/blank.
        user.setOrgId("  ");
        Jwt withoutOrg = decoder.decode(tokenService.issueAccessToken(user, issuedAt));
        assertThat(withoutOrg.getClaims()).doesNotContainKey("orgId");

        // Public key endpoint DTO never exposes private parameters.
        var publicResponse = tokenService.getPublicKey();
        assertThat(publicResponse.algorithm()).isEqualTo("RS256");
        assertThat(publicResponse.keyId()).isEqualTo("kid-2026");
        assertThat(publicResponse.publicKeyPem()).contains("-----BEGIN PUBLIC KEY-----");
        assertThat(publicResponse.keys()).hasSize(1);
        assertThat(publicResponse.keys().getFirst()).doesNotContainKeys("d", "p", "q", "dp", "dq", "qi");

        // Refresh token hashes are deterministic 64-char SHA-256 hex digests, distinct from raw tokens.
        String rawRefresh = tokenService.generateRefreshToken();
        String hash = tokenService.hashRefreshToken(rawRefresh);
        assertThat(rawRefresh).hasSizeGreaterThanOrEqualTo(40);
        assertThat(hash).hasSize(64).isNotEqualTo(rawRefresh);
        assertThat(tokenService.hashRefreshToken(rawRefresh)).isEqualTo(hash);
    }

    @Test
    void rejectsMismatchedPublicAndPrivateKeys() throws Exception {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        KeyPair first = generator.generateKeyPair();
        KeyPair second = generator.generateKeyPair();

        JwtProperties properties = new JwtProperties(
                "bad-kid",
                toPem("PRIVATE KEY", first.getPrivate().getEncoded()),
                toPem("PUBLIC KEY", second.getPublic().getEncoded()),
                null,
                null,
                Duration.ofMinutes(15),
                Duration.ofDays(7),
                false
        );

        KeyConfig keyConfig = new KeyConfig();
        assertThatThrownBy(() -> keyConfig.rsaSigningJwk(properties))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("does not match");
    }

    @Test
    void redactsPrivateKeyInPropertiesToStringAndRejectsTamperedOrExpiredTokens() throws Exception {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        KeyPair pair = generator.generateKeyPair();
        String privatePem = toPem("PRIVATE KEY", pair.getPrivate().getEncoded());

        JwtProperties properties = new JwtProperties(
                "kid-sec",
                privatePem,
                null,
                null,
                null,
                Duration.ofMinutes(15),
                Duration.ofDays(7),
                false
        );

        assertThat(properties.toString())
                .contains("[REDACTED]")
                .doesNotContain("BEGIN PRIVATE KEY")
                .doesNotContain(Base64.getEncoder().encodeToString(pair.getPrivate().getEncoded()).substring(0, 16));

        KeyConfig keyConfig = new KeyConfig();
        var rsaJwk = keyConfig.rsaSigningJwk(properties);
        var encoder = keyConfig.jwtEncoder(rsaJwk);
        JwtDecoder decoder = keyConfig.jwtDecoder(rsaJwk);
        var publicMaterial = keyConfig.publicJwtKeyMaterial(rsaJwk, properties);
        TokenService tokenService = new TokenService(encoder, properties, publicMaterial, new SecureRandom());

        UserEntity user = new UserEntity();
        user.setId(UUID.randomUUID());
        user.setRole(UserRole.USER);
        user.setRegion("in-south");

        // Expired token (issued 20 minutes ago with 15-minute TTL) is rejected.
        String expiredToken = tokenService.issueAccessToken(
                user, Instant.now().minus(Duration.ofMinutes(20)).truncatedTo(ChronoUnit.SECONDS));
        assertThatThrownBy(() -> decoder.decode(expiredToken))
                .hasMessageContaining("expired");

        // Tampered token signature/payload is rejected.
        String validToken = tokenService.issueAccessToken(user, Instant.now().truncatedTo(ChronoUnit.SECONDS));
        String[] parts = validToken.split("\\.");
        char flipped = parts[2].charAt(0) == 'A' ? 'B' : 'A';
        String tampered = parts[0] + "." + parts[1] + "." + flipped + parts[2].substring(1);
        assertThatThrownBy(() -> decoder.decode(tampered))
                .isInstanceOf(Exception.class);
    }

    private static String toPem(String label, byte[] der) {
        String body = Base64.getMimeEncoder(64, new byte[]{'\n'}).encodeToString(der);
        return "-----BEGIN " + label + "-----\n" + body + "\n-----END " + label + "-----";
    }
}

