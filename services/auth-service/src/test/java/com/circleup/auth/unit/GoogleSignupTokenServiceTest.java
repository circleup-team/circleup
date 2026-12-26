package com.circleup.auth.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.circleup.auth.config.GoogleAuthProperties;
import com.circleup.auth.exception.AuthUnauthorizedException;
import com.circleup.auth.service.AuthService;
import com.circleup.auth.service.GoogleIdentity;
import com.circleup.auth.service.GoogleSignupTokenService;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;

/** Unit tests for the in-memory HMAC sign-up token used between the two Google sign-up steps. */
class GoogleSignupTokenServiceTest {

    private static final Instant NOW = Instant.parse("2026-12-20T12:00:00Z");
    private static final GoogleIdentity IDENTITY =
            new GoogleIdentity("google-sub-123", "user@example.com", "Ada Lovelace");

    private static GoogleAuthProperties props() {
        return new GoogleAuthProperties("client", null, Duration.ofMinutes(10));
    }

    private static GoogleSignupTokenService service(Clock clock) {
        return new GoogleSignupTokenService(props(), clock, new SecureRandom());
    }

    @Test
    void roundTripsIdentity() {
        GoogleSignupTokenService service = service(Clock.fixed(NOW, ZoneOffset.UTC));

        GoogleIdentity back = service.verify(service.issue(IDENTITY));

        assertThat(back.subject()).isEqualTo(IDENTITY.subject());
        assertThat(back.email()).isEqualTo(IDENTITY.email());
        assertThat(back.name()).isEqualTo(IDENTITY.name());
    }

    @Test
    void rejectsTamperedBody() {
        GoogleSignupTokenService service = service(Clock.fixed(NOW, ZoneOffset.UTC));
        String token = service.issue(IDENTITY);
        // Flip a character in the signed body (before the final dot).
        String tampered = (token.charAt(0) == 'A' ? 'B' : 'A') + token.substring(1);

        assertInvalid(service, tampered);
    }

    @Test
    void rejectsExpiredToken() {
        MutableClock clock = new MutableClock(NOW);
        GoogleSignupTokenService service = service(clock);
        String token = service.issue(IDENTITY);

        clock.set(NOW.plus(Duration.ofMinutes(10).plusSeconds(1)));

        assertThatThrownBy(() -> service.verify(token))
                .isInstanceOf(AuthUnauthorizedException.class)
                .satisfies(ex -> assertThat(((AuthUnauthorizedException) ex).getCode())
                        .isEqualTo(AuthService.CODE_TOKEN_EXPIRED));
    }

    @Test
    void acceptsTokenJustBeforeExpiry() {
        MutableClock clock = new MutableClock(NOW);
        GoogleSignupTokenService service = service(clock);
        String token = service.issue(IDENTITY);

        clock.set(NOW.plus(Duration.ofMinutes(10)).minusSeconds(1));

        assertThat(service.verify(token).subject()).isEqualTo(IDENTITY.subject());
    }

    @Test
    void rejectsTokenFromAnotherInstanceKey() {
        GoogleSignupTokenService issuer = service(Clock.fixed(NOW, ZoneOffset.UTC));
        GoogleSignupTokenService other = service(Clock.fixed(NOW, ZoneOffset.UTC));

        assertInvalid(other, issuer.issue(IDENTITY));
    }

    @Test
    void rejectsGarbageAndNullAndNoSignature() {
        GoogleSignupTokenService service = service(Clock.fixed(NOW, ZoneOffset.UTC));
        assertInvalid(service, "garbage-no-dot");
        assertInvalid(service, null);
        assertInvalid(service, "body-without-trailing-dot.");
    }

    private static void assertInvalid(GoogleSignupTokenService service, String token) {
        assertThatThrownBy(() -> service.verify(token))
                .isInstanceOf(AuthUnauthorizedException.class)
                .satisfies(ex -> assertThat(((AuthUnauthorizedException) ex).getCode())
                        .isEqualTo(AuthService.CODE_INVALID_TOKEN));
    }

    /** Minimal settable clock so one service instance (one HMAC key) can be tested across time. */
    private static final class MutableClock extends Clock {
        private Instant instant;

        MutableClock(Instant instant) {
            this.instant = instant;
        }

        void set(Instant instant) {
            this.instant = instant;
        }

        @Override
        public Instant instant() {
            return instant;
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }
    }
}
