package com.circleup.auth.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.auth.config.JwtProperties;
import com.circleup.auth.config.KeyConfig;
import com.circleup.auth.dto.AuthResponse;
import com.circleup.auth.dto.LoginRequest;
import com.circleup.auth.dto.LogoutRequest;
import com.circleup.auth.dto.RefreshTokenRequest;
import com.circleup.auth.dto.RegisterRequest;
import com.circleup.auth.dto.VerifiedUserDto;
import com.circleup.auth.entity.RefreshTokenEntity;
import com.circleup.auth.entity.UserEntity;
import com.circleup.auth.entity.UserRole;
import com.circleup.auth.entity.UserStatus;
import com.circleup.auth.exception.AccountBlockedException;
import com.circleup.auth.exception.AccountLockedException;
import com.circleup.auth.exception.AuthConflictException;
import com.circleup.auth.exception.AuthRuleViolationException;
import com.circleup.auth.exception.AuthUnauthorizedException;
import com.circleup.auth.repository.RefreshTokenRepository;
import com.circleup.auth.repository.UserRepository;
import com.circleup.auth.rules.AuthRuleService;
import com.circleup.auth.rules.EffectiveAuthRulesResponse;
import com.circleup.auth.service.AuthRedisSecurityStore;
import com.circleup.auth.service.AuthService;
import com.circleup.auth.service.TokenService;
import com.circleup.auth.service.UserSessionService;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;

class AuthServiceTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-20T15:00:00Z");

    private UserRepository userRepository;
    private RefreshTokenRepository refreshTokenRepository;
    private AuthRuleService authRuleService;
    private PasswordEncoder passwordEncoder;
    private TokenService tokenService;
    private JwtDecoder jwtDecoder;
    private AuthRedisSecurityStore redisSecurityStore;
    private UserSessionService userSessions;
    private AuthService authService;

    @BeforeEach
    void setUp() {
        userRepository = mock(UserRepository.class);
        refreshTokenRepository = mock(RefreshTokenRepository.class);
        authRuleService = mock(AuthRuleService.class);
        redisSecurityStore = mock(AuthRedisSecurityStore.class);
        userSessions = mock(UserSessionService.class);

        JwtProperties jwtProps = new JwtProperties(
                "unit-kid", null, null, null, null,
                Duration.ofMinutes(15), Duration.ofDays(7), true
        );
        KeyConfig keyConfig = new KeyConfig();
        passwordEncoder = keyConfig.passwordEncoder();
        var jwk = keyConfig.rsaSigningJwk(jwtProps);
        jwtDecoder = keyConfig.jwtDecoder(jwk);
        tokenService = new TokenService(
                keyConfig.jwtEncoder(jwk),
                jwtProps,
                keyConfig.publicJwtKeyMaterial(jwk, jwtProps),
                new SecureRandom()
        );

        authService = new AuthService(
                userRepository,
                refreshTokenRepository,
                authRuleService,
                passwordEncoder,
                tokenService,
                jwtDecoder,
                redisSecurityStore,
                userSessions,
                Clock.fixed(FIXED_NOW, ZoneOffset.UTC)
        );
    }

    @Test
    void registersActiveStandardUserHashesPasswordAndStoresHashedRefreshToken() {
        LocalDate dob = LocalDate.of(2005, 5, 10);
        when(authRuleService.validateRegistrationEligibility(dob, "org-1", "in-south"))
                .thenReturn(new EffectiveAuthRulesResponse(13, 100, true, "org-1", "in-south"));
        when(userRepository.existsByEmailIgnoreCase("alice@example.com")).thenReturn(false);
        when(userRepository.existsByPhone("+919876543210")).thenReturn(false);
        when(userRepository.saveAndFlush(any(UserEntity.class))).thenAnswer(inv -> {
            UserEntity u = inv.getArgument(0);
            u.setId(UUID.randomUUID());
            return u;
        });
        when(refreshTokenRepository.saveAndFlush(any(RefreshTokenEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        AuthResponse response = authService.register(new RegisterRequest(
                "Alice", "Alice@Example.com", "+919876543210", "Secret123", dob, "in-south", "org-1"
        ));

        ArgumentCaptor<UserEntity> userCaptor = ArgumentCaptor.forClass(UserEntity.class);
        verify(userRepository).saveAndFlush(userCaptor.capture());
        UserEntity savedUser = userCaptor.getValue();
        assertThat(savedUser.getRole()).isEqualTo(UserRole.USER);
        assertThat(savedUser.getStatus()).isEqualTo(UserStatus.ACTIVE);
        assertThat(savedUser.getEmail()).isEqualTo("alice@example.com");
        assertThat(passwordEncoder.matches("Secret123", savedUser.getPasswordHash())).isTrue();
        assertThat(savedUser.getPasswordHash()).startsWith("$2");

        ArgumentCaptor<RefreshTokenEntity> tokenCaptor = ArgumentCaptor.forClass(RefreshTokenEntity.class);
        verify(refreshTokenRepository).saveAndFlush(tokenCaptor.capture());
        RefreshTokenEntity storedToken = tokenCaptor.getValue();
        assertThat(storedToken.getExpiresAt()).isEqualTo(FIXED_NOW.plus(Duration.ofDays(7)));
        assertThat(storedToken.getTokenHash()).isEqualTo(tokenService.hashRefreshToken(response.refreshToken()));
        assertThat(storedToken.getTokenHash()).isNotEqualTo(response.refreshToken());

        assertThat(response.tokenType()).isEqualTo("Bearer");
        assertThat(response.expiresIn()).isEqualTo(900L);
        assertThat(response.user().role()).isEqualTo(UserRole.USER);
        assertThat(response.user().status()).isEqualTo(UserStatus.ACTIVE);
    }

    @Test
    void rejectsUnderageDisabledAndDuplicateRegistration() {
        LocalDate dob = LocalDate.of(2014, 1, 1);
        when(authRuleService.validateRegistrationEligibility(dob, null, "in-south"))
                .thenThrow(new AuthRuleViolationException(
                        HttpStatus.valueOf(422), AuthRuleService.CODE_AGE_NOT_ALLOWED, "Age 12 not allowed"
                ));

        assertThatThrownBy(() -> authService.register(new RegisterRequest(
                "Kid", "kid@example.com", "+919000000001", "Pass1234", dob, "in-south", null
        ))).isInstanceOf(AuthRuleViolationException.class)
                .extracting("code").isEqualTo("AGE_NOT_ALLOWED");

        LocalDate adultDob = LocalDate.of(2000, 1, 1);
        when(authRuleService.validateRegistrationEligibility(adultDob, null, "in-south"))
                .thenReturn(new EffectiveAuthRulesResponse(13, 100, true, null, "in-south"));
        when(userRepository.existsByEmailIgnoreCase("dup@example.com")).thenReturn(true);

        assertThatThrownBy(() -> authService.register(new RegisterRequest(
                "Dup", "dup@example.com", "+919000000002", "Pass1234", adultDob, "in-south", null
        ))).isInstanceOf(AuthConflictException.class)
                .extracting("code").isEqualTo(AuthService.CODE_DUPLICATE_EMAIL);
    }

    @Test
    void handlesLoginSuccessWrongPasswordAndBlockedUser() {
        UserEntity active = userEntity(UserStatus.ACTIVE, "GoodPass1");
        when(userRepository.findForLogin("user@example.com")).thenReturn(Optional.of(active));
        when(refreshTokenRepository.saveAndFlush(any(RefreshTokenEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        AuthResponse ok = authService.login(new LoginRequest("user@example.com", "GoodPass1"));
        assertThat(ok.accessToken()).isNotBlank();
        assertThat(ok.refreshToken()).isNotBlank();

        assertThatThrownBy(() -> authService.login(new LoginRequest("user@example.com", "WrongPass9")))
                .isInstanceOf(AuthUnauthorizedException.class)
                .extracting("code").isEqualTo(AuthService.CODE_INVALID_CREDENTIALS);

        UserEntity blocked = userEntity(UserStatus.BLOCKED, "GoodPass1");
        when(userRepository.findForLogin("blocked@example.com")).thenReturn(Optional.of(blocked));
        assertThatThrownBy(() -> authService.login(new LoginRequest("blocked@example.com", "GoodPass1")))
                .isInstanceOf(AccountBlockedException.class)
                .extracting("code").isEqualTo(AuthService.CODE_ACCOUNT_BLOCKED);
    }

    @Test
    void rotatesRefreshTokenAndRejectsExpiredRevokedConcurrentReuseAndBlockedUsers() {
        UserEntity active = userEntity(UserStatus.ACTIVE, "GoodPass1");
        String raw = "valid-raw-token";
        String hash = tokenService.hashRefreshToken(raw);
        RefreshTokenEntity stored = refreshEntity(active.getId(), hash, FIXED_NOW.plus(Duration.ofDays(3)), null);

        when(refreshTokenRepository.findByTokenHash(hash)).thenReturn(Optional.of(stored));
        when(userRepository.findByIdForUpdate(active.getId())).thenReturn(Optional.of(active));
        when(refreshTokenRepository.consumeActiveToken(hash, FIXED_NOW)).thenReturn(1);
        when(refreshTokenRepository.saveAndFlush(any(RefreshTokenEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        AuthResponse rotated = authService.refresh(new RefreshTokenRequest(raw));
        assertThat(rotated.refreshToken()).isNotEqualTo(raw);

        // Concurrent reuse: second caller gets consumeActiveToken == 0 -> rejected 401.
        when(refreshTokenRepository.consumeActiveToken(hash, FIXED_NOW)).thenReturn(0);
        assertThatThrownBy(() -> authService.refresh(new RefreshTokenRequest(raw)))
                .isInstanceOf(AuthUnauthorizedException.class)
                .extracting("code").isEqualTo(AuthService.CODE_TOKEN_REVOKED);

        // Expired token -> 401 TOKEN_EXPIRED.
        RefreshTokenEntity expired = refreshEntity(active.getId(), "exp-hash", FIXED_NOW.minusSeconds(1), null);
        when(refreshTokenRepository.findByTokenHash(tokenService.hashRefreshToken("exp-raw")))
                .thenReturn(Optional.of(expired));
        assertThatThrownBy(() -> authService.refresh(new RefreshTokenRequest("exp-raw")))
                .isInstanceOf(AuthUnauthorizedException.class)
                .extracting("code").isEqualTo(AuthService.CODE_TOKEN_EXPIRED);

        // Revoked token -> 401 TOKEN_REVOKED.
        RefreshTokenEntity revoked = refreshEntity(
                active.getId(), "rev-hash", FIXED_NOW.plus(Duration.ofDays(1)), FIXED_NOW.minusSeconds(60));
        when(refreshTokenRepository.findByTokenHash(tokenService.hashRefreshToken("rev-raw")))
                .thenReturn(Optional.of(revoked));
        assertThatThrownBy(() -> authService.refresh(new RefreshTokenRequest("rev-raw")))
                .isInstanceOf(AuthUnauthorizedException.class)
                .extracting("code").isEqualTo(AuthService.CODE_TOKEN_REVOKED);

        // TC-AUTH-07: Blocked user -> 403 ACCOUNT_BLOCKED.
        active.setStatus(UserStatus.BLOCKED);
        assertThatThrownBy(() -> authService.refresh(new RefreshTokenRequest(raw)))
                .isInstanceOf(AccountBlockedException.class)
                .extracting("code").isEqualTo(AuthService.CODE_ACCOUNT_BLOCKED);
    }

    @Test
    void logoutRevokesOwnTokensAndRejectsForeignTokenRevocation() {
        UUID userId = UUID.randomUUID();
        UUID otherUserId = UUID.randomUUID();
        String ownRaw = "own-refresh-token";
        String ownHash = tokenService.hashRefreshToken(ownRaw);
        when(refreshTokenRepository.findByTokenHash(ownHash))
                .thenReturn(Optional.of(refreshEntity(userId, ownHash, FIXED_NOW.plus(Duration.ofDays(5)), null)));

        authService.logout(userId, new LogoutRequest(ownRaw));
        verify(refreshTokenRepository).revokeActiveTokenByUser(ownHash, userId, FIXED_NOW);

        authService.logout(userId, null);
        verify(refreshTokenRepository).revokeAllActiveByUserId(userId, FIXED_NOW);

        String foreignRaw = "foreign-refresh-token";
        String foreignHash = tokenService.hashRefreshToken(foreignRaw);
        when(refreshTokenRepository.findByTokenHash(foreignHash))
                .thenReturn(Optional.of(refreshEntity(otherUserId, foreignHash, FIXED_NOW.plus(Duration.ofDays(5)), null)));

        assertThatThrownBy(() -> authService.logout(userId, new LogoutRequest(foreignRaw)))
                .isInstanceOf(AccessDeniedException.class);
    }

    @Test
    void verifiesBearerWebSocketAndQueryTokensAndRejectsRevokedExpiredTamperedAndBlocked() {
        AuthService liveClockService = new AuthService(
                userRepository, refreshTokenRepository, authRuleService,
                passwordEncoder, tokenService, jwtDecoder, redisSecurityStore, userSessions, Clock.systemUTC()
        );
        UserEntity active = userEntity(UserStatus.ACTIVE, "GoodPass1");
        active.setOrgId("org-1");
        String accessToken = tokenService.issueAccessToken(active, Instant.now());
        Jwt decoded = jwtDecoder.decode(accessToken);

        when(redisSecurityStore.isAccessTokenBlacklisted(decoded.getId())).thenReturn(false);
        when(userRepository.findById(active.getId())).thenReturn(Optional.of(active));

        VerifiedUserDto viaBearer = liveClockService.verifyToken("Bearer " + accessToken, null, null);
        assertThat(viaBearer.userId()).isEqualTo(active.getId());
        assertThat(viaBearer.role()).isEqualTo("USER");
        assertThat(viaBearer.region()).isEqualTo("in-south");
        assertThat(viaBearer.orgId()).isEqualTo("org-1");

        VerifiedUserDto viaWsProtocol = liveClockService.verifyToken(null, "bearer, " + accessToken, null);
        assertThat(viaWsProtocol.userId()).isEqualTo(active.getId());

        VerifiedUserDto viaQuery = liveClockService.verifyToken(null, null, "/ws/location?token=" + accessToken);
        assertThat(viaQuery.userId()).isEqualTo(active.getId());

        Instant epoch = decoded.getIssuedAt().plusMillis(123);
        active.setTokensValidAfter(epoch);
        assertThatThrownBy(() -> liveClockService.verifyToken("Bearer " + accessToken, null, null))
                .isInstanceOf(AuthUnauthorizedException.class)
                .extracting("code").isEqualTo(AuthService.CODE_TOKEN_REVOKED);
        String fresh = tokenService.issueAccessToken(active, epoch);
        assertThat(liveClockService.verifyToken("Bearer " + fresh, null, null).userId()).isEqualTo(active.getId());
        active.setTokensValidAfter(epoch.plusMillis(1));
        assertThatThrownBy(() -> liveClockService.verifyToken("Bearer " + fresh, null, null))
                .isInstanceOf(AuthUnauthorizedException.class);
        active.setTokensValidAfter(null);

        assertThatThrownBy(() -> liveClockService.verifyToken(null, null, null))
                .isInstanceOf(AuthUnauthorizedException.class)
                .extracting("code").isEqualTo(AuthService.CODE_INVALID_TOKEN);

        assertThatThrownBy(() -> liveClockService.verifyToken("Bearer " + accessToken + "tamper", null, null))
                .isInstanceOf(AuthUnauthorizedException.class)
                .extracting("code").isEqualTo(AuthService.CODE_INVALID_TOKEN);

        String expiredToken = tokenService.issueAccessToken(active, Instant.now().minus(Duration.ofMinutes(20)));
        assertThatThrownBy(() -> liveClockService.verifyToken("Bearer " + expiredToken, null, null))
                .isInstanceOf(AuthUnauthorizedException.class)
                .extracting("code").isEqualTo(AuthService.CODE_INVALID_TOKEN);

        when(redisSecurityStore.isAccessTokenBlacklisted(decoded.getId())).thenReturn(true);
        assertThatThrownBy(() -> liveClockService.verifyToken("Bearer " + accessToken, null, null))
                .isInstanceOf(AuthUnauthorizedException.class)
                .extracting("code").isEqualTo(AuthService.CODE_TOKEN_REVOKED);

        when(redisSecurityStore.isAccessTokenBlacklisted(decoded.getId())).thenReturn(false);
        active.setStatus(UserStatus.BLOCKED);
        assertThatThrownBy(() -> liveClockService.verifyToken("Bearer " + accessToken, null, null))
                .isInstanceOf(AccountBlockedException.class)
                .extracting("code").isEqualTo(AuthService.CODE_ACCOUNT_BLOCKED);
    }

    @Test
    void enforcesFiveFailureLoginLockoutAndClearsAttemptsOnSuccess() {
        UserEntity active = userEntity(UserStatus.ACTIVE, "GoodPass1");
        when(userRepository.findForLogin("user@example.com")).thenReturn(Optional.of(active));
        when(refreshTokenRepository.saveAndFlush(any(RefreshTokenEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        when(redisSecurityStore.isLoginLocked("user@example.com")).thenReturn(false);
        when(redisSecurityStore.recordFailedLoginAttempt("user@example.com")).thenReturn(1L, 2L, 3L, 4L, 5L);

        for (int i = 0; i < 4; i++) {
            assertThatThrownBy(() -> authService.login(new LoginRequest("user@example.com", "WrongPass9")))
                    .isInstanceOf(AuthUnauthorizedException.class)
                    .extracting("code").isEqualTo(AuthService.CODE_INVALID_CREDENTIALS);
        }

        assertThatThrownBy(() -> authService.login(new LoginRequest("User@Example.com", "WrongPass9")))
                .isInstanceOf(AccountLockedException.class)
                .extracting("code").isEqualTo(AuthService.CODE_ACCOUNT_LOCKED);

        when(redisSecurityStore.isLoginLocked("user@example.com")).thenReturn(true);
        assertThatThrownBy(() -> authService.login(new LoginRequest("user@example.com", "GoodPass1")))
                .isInstanceOf(AccountLockedException.class)
                .extracting("code").isEqualTo(AuthService.CODE_ACCOUNT_LOCKED);

        when(redisSecurityStore.isLoginLocked("user@example.com")).thenReturn(false);
        AuthResponse ok = authService.login(new LoginRequest("user@example.com", "GoodPass1"));
        assertThat(ok.accessToken()).isNotBlank();
        verify(redisSecurityStore).clearFailedLoginAttempts("user@example.com");
    }

    @Test
    void logoutBlacklistsAccessTokenJtiAndRejectsForeignAccessToken() {
        AuthService liveClockService = new AuthService(
                userRepository, refreshTokenRepository, authRuleService,
                passwordEncoder, tokenService, jwtDecoder, redisSecurityStore, userSessions, Clock.systemUTC()
        );
        UserEntity caller = userEntity(UserStatus.ACTIVE, "GoodPass1");
        String callerJwt = tokenService.issueAccessToken(caller, Instant.now());
        Jwt decodedCaller = jwtDecoder.decode(callerJwt);

        liveClockService.logout(caller.getId(), "Bearer " + callerJwt, null);
        verify(redisSecurityStore).blacklistAccessToken(
                eq(decodedCaller.getId()), eq(decodedCaller.getExpiresAt()), any(Instant.class)
        );
        verify(refreshTokenRepository).revokeAllActiveByUserId(eq(caller.getId()), any(Instant.class));

        UserEntity other = userEntity(UserStatus.ACTIVE, "GoodPass1");
        String otherJwt = tokenService.issueAccessToken(other, Instant.now());
        assertThatThrownBy(() -> liveClockService.logout(caller.getId(), "Bearer " + otherJwt, null))
                .isInstanceOf(AccessDeniedException.class);
    }

    private UserEntity userEntity(UserStatus status, String rawPassword) {
        UserEntity user = new UserEntity();
        user.setId(UUID.randomUUID());
        user.setName("Test User");
        user.setEmail("user@example.com");
        user.setPhone("+919876543210");
        user.setPasswordHash(passwordEncoder.encode(rawPassword));
        user.setDateOfBirth(LocalDate.of(2000, 1, 1));
        user.setRegion("in-south");
        user.setRole(UserRole.USER);
        user.setStatus(status);
        user.setCreatedAt(FIXED_NOW);
        return user;
    }

    private static RefreshTokenEntity refreshEntity(
            UUID userId,
            String hash,
            Instant expiresAt,
            Instant revokedAt
    ) {
        RefreshTokenEntity entity = new RefreshTokenEntity();
        entity.setId(UUID.randomUUID());
        entity.setUserId(userId);
        entity.setTokenHash(hash);
        entity.setExpiresAt(expiresAt);
        entity.setRevokedAt(revokedAt);
        return entity;
    }
}

