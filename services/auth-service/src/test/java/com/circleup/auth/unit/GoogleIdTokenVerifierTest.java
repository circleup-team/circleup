package com.circleup.auth.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.circleup.auth.exception.AuthRuleViolationException;
import com.circleup.auth.exception.AuthUnauthorizedException;
import com.circleup.auth.service.GoogleIdTokenVerifier;
import com.circleup.auth.service.GoogleIdentity;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.JWSSigner;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.interfaces.RSAPrivateKey;
import java.security.interfaces.RSAPublicKey;
import java.time.Instant;
import java.util.Date;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.security.oauth2.jose.jws.SignatureAlgorithm;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;

/**
 * Unit tests for {@link GoogleIdTokenVerifier}. Tokens are signed with a throwaway RSA key and the decoder
 * is built with its public half via {@link NimbusJwtDecoder#withPublicKey}, so the signature and expiry are
 * checked for real; everything else the verifier enforces itself.
 */
class GoogleIdTokenVerifierTest {

    private static final String CLIENT_ID = "test-client.apps.googleusercontent.com";

    private static RSAPublicKey publicKey;
    private static RSAPrivateKey privateKey;
    private static RSAPrivateKey otherPrivateKey;
    private static GoogleIdTokenVerifier verifier;

    @BeforeAll
    static void setUp() throws Exception {
        KeyPair pair = rsa();
        publicKey = (RSAPublicKey) pair.getPublic();
        privateKey = (RSAPrivateKey) pair.getPrivate();
        otherPrivateKey = (RSAPrivateKey) rsa().getPrivate();

        JwtDecoder decoder = NimbusJwtDecoder.withPublicKey(publicKey)
                .signatureAlgorithm(SignatureAlgorithm.RS256)
                .build();
        verifier = new GoogleIdTokenVerifier(CLIENT_ID, decoder);
    }

    private static KeyPair rsa() throws Exception {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        return generator.generateKeyPair();
    }

    /** A valid Google ID token with overridable claims, signed by {@code signer}. */
    private static String token(RSAPrivateKey signer, Instant expiresAt, Map<String, Object> overrides)
            throws Exception {
        JWTClaimsSet.Builder claims = new JWTClaimsSet.Builder()
                .subject("google-sub-123")
                .audience(CLIENT_ID)
                .issuer("https://accounts.google.com")
                .expirationTime(Date.from(expiresAt))
                .claim("email_verified", true)
                .claim("email", "User@Example.COM")
                .claim("name", "Ada Lovelace");
        overrides.forEach(claims::claim);
        SignedJWT jwt = new SignedJWT(new JWSHeader(JWSAlgorithm.RS256), claims.build());
        JWSSigner jwsSigner = new RSASSASigner(signer);
        jwt.sign(jwsSigner);
        return jwt.serialize();
    }

    private static String validToken() throws Exception {
        return token(privateKey, Instant.now().plusSeconds(600), Map.of());
    }

    @Test
    void verifiesValidTokenAndNormalisesEmail() throws Exception {
        GoogleIdentity identity = verifier.verify(validToken());

        assertThat(identity.subject()).isEqualTo("google-sub-123");
        assertThat(identity.email()).isEqualTo("user@example.com");
        assertThat(identity.name()).isEqualTo("Ada Lovelace");
    }

    @Test
    void acceptsEmailVerifiedAsStringTrue() throws Exception {
        String jwt = token(privateKey, Instant.now().plusSeconds(600), Map.of("email_verified", "true"));
        assertThat(verifier.verify(jwt).email()).isEqualTo("user@example.com");
    }

    @Test
    void fallsBackToEmailLocalPartWhenNameBlank() throws Exception {
        String jwt = token(privateKey, Instant.now().plusSeconds(600), Map.of("name", "  "));
        // Fallback is the local part of the raw email claim (before it is lower-cased for the subject).
        assertThat(verifier.verify(jwt).name()).isEqualTo("User");
    }

    @Test
    void rejectsWrongAudience() throws Exception {
        String jwt = token(privateKey, Instant.now().plusSeconds(600), Map.of("aud", "someone-else"));
        assertInvalid(jwt);
    }

    @Test
    void rejectsWrongIssuer() throws Exception {
        String jwt = token(privateKey, Instant.now().plusSeconds(600), Map.of("iss", "https://evil.example"));
        assertInvalid(jwt);
    }

    @Test
    void rejectsUnverifiedEmail() throws Exception {
        String jwt = token(privateKey, Instant.now().plusSeconds(600), Map.of("email_verified", false));
        assertInvalid(jwt);
    }

    @Test
    void rejectsMissingEmail() throws Exception {
        JWTClaimsSet claims = new JWTClaimsSet.Builder()
                .subject("google-sub-123")
                .audience(CLIENT_ID)
                .issuer("https://accounts.google.com")
                .expirationTime(Date.from(Instant.now().plusSeconds(600)))
                .claim("email_verified", true)
                .build();
        SignedJWT jwt = new SignedJWT(new JWSHeader(JWSAlgorithm.RS256), claims);
        jwt.sign(new RSASSASigner(privateKey));
        assertInvalid(jwt.serialize());
    }

    @Test
    void rejectsExpiredToken() throws Exception {
        String jwt = token(privateKey, Instant.now().minusSeconds(300), Map.of());
        assertInvalid(jwt);
    }

    @Test
    void rejectsTamperedSignature() throws Exception {
        String jwt = token(otherPrivateKey, Instant.now().plusSeconds(600), Map.of());
        assertInvalid(jwt);
    }

    @Test
    void rejectsGarbage() {
        assertInvalid("not.a.jwt");
    }

    @Test
    void rejectsBlankCredential() {
        assertInvalid("   ");
    }

    @Test
    void rejectsOverlongSubject() throws Exception {
        String jwt = token(privateKey, Instant.now().plusSeconds(600), Map.of("sub", "x".repeat(65)));
        assertInvalid(jwt);
    }

    @Test
    void disabledVerifierFailsClosedWithoutTouchingDecoder() {
        JwtDecoder exploding = t -> {
            throw new AssertionError("decoder must not run when the feature is disabled");
        };
        GoogleIdTokenVerifier disabled = new GoogleIdTokenVerifier("", exploding);

        assertThat(disabled.isEnabled()).isFalse();
        assertThatThrownBy(() -> disabled.verify("anything"))
                .isInstanceOf(AuthRuleViolationException.class)
                .satisfies(ex -> {
                    AuthRuleViolationException e = (AuthRuleViolationException) ex;
                    assertThat(e.getStatus()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
                    assertThat(e.getCode()).isEqualTo(GoogleIdTokenVerifier.CODE_GOOGLE_DISABLED);
                });
    }

    private static void assertInvalid(String credential) {
        assertThatThrownBy(() -> verifier.verify(credential))
                .isInstanceOf(AuthUnauthorizedException.class)
                .satisfies(ex -> assertThat(((AuthUnauthorizedException) ex).getCode())
                        .isEqualTo(GoogleIdTokenVerifier.CODE_INVALID_GOOGLE_TOKEN));
    }
}
