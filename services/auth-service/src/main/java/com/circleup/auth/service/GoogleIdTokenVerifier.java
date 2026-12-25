package com.circleup.auth.service;

import com.circleup.auth.exception.AuthRuleViolationException;
import com.circleup.auth.exception.AuthUnauthorizedException;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtException;

/**
 * Verifies a Google ID token ("credential") from Google Identity Services.
 *
 * <p>The decoder checks the RS256 signature against Google's published keys and the expiry. On top of
 * that this class enforces what the decoder cannot: the token was issued for <em>our</em> OAuth client
 * ({@code aud}), by Google ({@code iss}), and Google verified the email address ({@code email_verified}).
 * Every failure is reported as the same 401 so callers learn nothing about which check failed.
 */
public class GoogleIdTokenVerifier {

    public static final String CODE_INVALID_GOOGLE_TOKEN = "INVALID_GOOGLE_TOKEN";
    public static final String CODE_GOOGLE_DISABLED = "GOOGLE_LOGIN_DISABLED";

    static final Set<String> ISSUERS = Set.of("https://accounts.google.com", "accounts.google.com");
    private static final int MAX_CREDENTIAL_LENGTH = 8192;
    private static final int MAX_SUBJECT_LENGTH = 64;
    private static final int MAX_EMAIL_LENGTH = 255;

    private final String clientId;
    private final JwtDecoder decoder;

    public GoogleIdTokenVerifier(String clientId, JwtDecoder decoder) {
        this.clientId = Objects.requireNonNull(clientId, "clientId must not be null").trim();
        this.decoder = Objects.requireNonNull(decoder, "decoder must not be null");
    }

    public boolean isEnabled() {
        return !clientId.isEmpty();
    }

    public GoogleIdentity verify(String credential) {
        if (!isEnabled()) {
            throw new AuthRuleViolationException(
                    HttpStatus.SERVICE_UNAVAILABLE, CODE_GOOGLE_DISABLED, "Google sign-in is not available");
        }
        if (credential == null || credential.isBlank() || credential.length() > MAX_CREDENTIAL_LENGTH) {
            throw invalid();
        }

        Jwt jwt;
        try {
            jwt = decoder.decode(credential.trim());
        } catch (JwtException | IllegalStateException ex) {
            throw invalid();
        }

        List<String> audience = jwt.getAudience();
        if (audience == null || !audience.contains(clientId)) {
            throw invalid();
        }
        String issuer = jwt.getClaimAsString("iss");
        if (issuer == null || !ISSUERS.contains(issuer)) {
            throw invalid();
        }
        if (!isTrue(jwt.getClaim("email_verified"))) {
            throw invalid();
        }

        String subject = jwt.getSubject();
        String email = jwt.getClaimAsString("email");
        if (subject == null || subject.isBlank() || subject.length() > MAX_SUBJECT_LENGTH
                || email == null || email.isBlank() || email.length() > MAX_EMAIL_LENGTH) {
            throw invalid();
        }
        String name = jwt.getClaimAsString("name");
        return new GoogleIdentity(subject, email.trim().toLowerCase(Locale.ROOT), cleanName(name, email));
    }

    private static boolean isTrue(Object claim) {
        if (claim instanceof Boolean value) {
            return value;
        }
        return claim instanceof String text && "true".equalsIgnoreCase(text);
    }

    /** Strips control characters and caps the length to the {@code users.name} column. */
    static String cleanName(String name, String email) {
        String cleaned = name == null ? "" : name.replaceAll("\\p{Cntrl}", " ").trim();
        if (cleaned.isEmpty()) {
            int at = email.indexOf('@');
            cleaned = at > 0 ? email.substring(0, at) : email;
        }
        return cleaned.length() > 120 ? cleaned.substring(0, 120) : cleaned;
    }

    private static AuthUnauthorizedException invalid() {
        return new AuthUnauthorizedException(CODE_INVALID_GOOGLE_TOKEN, "Google sign-in could not be verified");
    }
}
