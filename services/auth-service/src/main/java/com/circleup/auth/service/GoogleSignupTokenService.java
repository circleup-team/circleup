package com.circleup.auth.service;

import com.circleup.auth.config.GoogleAuthProperties;
import com.circleup.auth.exception.AuthUnauthorizedException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.util.Base64;
import java.util.Objects;
import java.util.UUID;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.stereotype.Component;

/**
 * Short-lived proof that a Google account was just verified, handed to the browser between the two steps
 * of a first-time Google sign-up (step 1 verifies Google, step 2 collects date of birth and phone).
 *
 * <p>It is an HMAC-signed value, <strong>not</strong> a JWT, and it uses a random key that lives only in
 * memory. That is deliberate: it can never be accepted as an access token by {@code /auth/verify}, and a
 * restart simply makes the person start step 1 again. No account exists until step 2 succeeds.
 */
@Component
public class GoogleSignupTokenService {

    static final String PURPOSE = "google-signup";
    private static final String HMAC = "HmacSHA256";

    private final byte[] key;
    private final java.time.Duration ttl;
    private final Clock clock;

    public GoogleSignupTokenService(GoogleAuthProperties properties, Clock clock, SecureRandom secureRandom) {
        this.ttl = Objects.requireNonNull(properties, "properties must not be null").signupTokenTtl();
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
        this.key = new byte[32];
        Objects.requireNonNull(secureRandom, "secureRandom must not be null").nextBytes(key);
    }

    public String issue(GoogleIdentity identity) {
        Instant expiresAt = Instant.now(clock).plus(ttl);
        String body = String.join(".",
                enc(PURPOSE),
                enc(identity.subject()),
                enc(identity.email()),
                enc(identity.name()),
                enc(Long.toString(expiresAt.getEpochSecond())),
                enc(UUID.randomUUID().toString()));
        return body + "." + sign(body);
    }

    public GoogleIdentity verify(String token) {
        if (token == null || token.length() > 4096) {
            throw invalid();
        }
        int cut = token.lastIndexOf('.');
        if (cut <= 0 || cut == token.length() - 1) {
            throw invalid();
        }
        String body = token.substring(0, cut);
        byte[] given;
        try {
            given = Base64.getUrlDecoder().decode(token.substring(cut + 1));
        } catch (IllegalArgumentException ex) {
            throw invalid();
        }
        byte[] expected = mac(body);
        if (!MessageDigest.isEqual(given, expected)) {
            throw invalid();
        }

        String[] parts = body.split("\\.", -1);
        if (parts.length != 6) {
            throw invalid();
        }
        try {
            if (!PURPOSE.equals(dec(parts[0]))) {
                throw invalid();
            }
            long exp = Long.parseLong(dec(parts[4]));
            if (!Instant.now(clock).isBefore(Instant.ofEpochSecond(exp))) {
                throw new AuthUnauthorizedException(
                        AuthService.CODE_TOKEN_EXPIRED, "Google sign-up expired. Start again.");
            }
            return new GoogleIdentity(dec(parts[1]), dec(parts[2]), dec(parts[3]));
        } catch (IllegalArgumentException ex) {
            throw invalid();
        }
    }

    private String sign(String body) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(mac(body));
    }

    private byte[] mac(String body) {
        try {
            Mac mac = Mac.getInstance(HMAC);
            mac.init(new SecretKeySpec(key, HMAC));
            return mac.doFinal(body.getBytes(StandardCharsets.UTF_8));
        } catch (GeneralSecurityException ex) {
            throw new IllegalStateException("HMAC unavailable", ex);
        }
    }

    private static String enc(String value) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(value.getBytes(StandardCharsets.UTF_8));
    }

    private static String dec(String value) {
        return new String(Base64.getUrlDecoder().decode(value), StandardCharsets.UTF_8);
    }

    private static AuthUnauthorizedException invalid() {
        return new AuthUnauthorizedException(AuthService.CODE_INVALID_TOKEN, "Google sign-up is not valid. Start again.");
    }
}
