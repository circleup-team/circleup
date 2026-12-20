package com.circleup.auth.service;

import com.circleup.auth.dto.AuthResponse;
import com.circleup.auth.dto.LoginRequest;
import com.circleup.auth.dto.LogoutRequest;
import com.circleup.auth.dto.LogoutResponse;
import com.circleup.auth.dto.PublicKeyResponse;
import com.circleup.auth.dto.RefreshTokenRequest;
import com.circleup.auth.dto.RegisterRequest;
import com.circleup.auth.dto.UserSummaryDto;
import com.circleup.auth.entity.RefreshTokenEntity;
import com.circleup.auth.entity.UserEntity;
import com.circleup.auth.entity.UserRole;
import com.circleup.auth.entity.UserStatus;
import com.circleup.auth.exception.AccountBlockedException;
import com.circleup.auth.exception.AuthConflictException;
import com.circleup.auth.exception.AuthUnauthorizedException;
import com.circleup.auth.repository.RefreshTokenRepository;
import com.circleup.auth.repository.UserRepository;
import com.circleup.auth.rules.AuthRuleService;
import java.time.Clock;
import java.time.Instant;
import java.util.Locale;
import java.util.Objects;
import java.util.UUID;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Core Auth Service handling registration, credential verification, refresh-token rotation,
 * and refresh-token revocation during logout.
 */
@Service
public class AuthService {

    public static final String CODE_DUPLICATE_EMAIL = "DUPLICATE_EMAIL";
    public static final String CODE_DUPLICATE_PHONE = "DUPLICATE_PHONE";
    public static final String CODE_INVALID_CREDENTIALS = "INVALID_CREDENTIALS";
    public static final String CODE_ACCOUNT_BLOCKED = "ACCOUNT_BLOCKED";
    public static final String CODE_INVALID_TOKEN = "INVALID_TOKEN";
    public static final String CODE_TOKEN_EXPIRED = "TOKEN_EXPIRED";
    public static final String CODE_TOKEN_REVOKED = "TOKEN_REVOKED";

    private static final String TOKEN_TYPE_BEARER = "Bearer";

    private final UserRepository userRepository;
    private final RefreshTokenRepository refreshTokenRepository;
    private final AuthRuleService authRuleService;
    private final PasswordEncoder passwordEncoder;
    private final TokenService tokenService;
    private final Clock clock;

    public AuthService(
            UserRepository userRepository,
            RefreshTokenRepository refreshTokenRepository,
            AuthRuleService authRuleService,
            PasswordEncoder passwordEncoder,
            TokenService tokenService,
            Clock clock
    ) {
        this.userRepository = Objects.requireNonNull(userRepository, "userRepository must not be null");
        this.refreshTokenRepository = Objects.requireNonNull(
                refreshTokenRepository, "refreshTokenRepository must not be null");
        this.authRuleService = Objects.requireNonNull(authRuleService, "authRuleService must not be null");
        this.passwordEncoder = Objects.requireNonNull(passwordEncoder, "passwordEncoder must not be null");
        this.tokenService = Objects.requireNonNull(tokenService, "tokenService must not be null");
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
    }

    /**
     * Registers a new {@code USER}/{@code ACTIVE} account after enforcing scoped {@code R-AUTH-1}
     * and {@code R-AUTH-2} rules and hashing the password with BCrypt.
     */
    @Transactional
    public AuthResponse register(RegisterRequest request) {
        Objects.requireNonNull(request, "request must not be null");

        String name = request.name().trim();
        String email = normalizeEmail(request.email());
        String phone = request.phone().trim();
        String region = request.region().trim();
        String orgId = normalizeOptional(request.orgId());

        authRuleService.validateRegistrationEligibility(request.dateOfBirth(), orgId, region);

        if (userRepository.existsByEmailIgnoreCase(email)) {
            throw new AuthConflictException(CODE_DUPLICATE_EMAIL, "Email is already registered");
        }
        if (userRepository.existsByPhone(phone)) {
            throw new AuthConflictException(CODE_DUPLICATE_PHONE, "Phone number is already registered");
        }

        Instant now = Instant.now(clock);
        UserEntity user = new UserEntity();
        user.setName(name);
        user.setEmail(email);
        user.setPhone(phone);
        user.setPasswordHash(passwordEncoder.encode(request.password()));
        user.setDateOfBirth(request.dateOfBirth());
        user.setRegion(region);
        user.setOrgId(orgId);
        user.setRole(UserRole.USER);
        user.setStatus(UserStatus.ACTIVE);
        user.setCreatedAt(now);
        user.setUpdatedAt(now);

        UserEntity savedUser = userRepository.saveAndFlush(user);
        return issueTokenPair(savedUser, now);
    }

    /**
     * Authenticates email and password via BCrypt, rejecting {@code BLOCKED} accounts with 403.
     */
    @Transactional
    public AuthResponse login(LoginRequest request) {
        Objects.requireNonNull(request, "request must not be null");

        String email = normalizeEmail(request.email());
        UserEntity user = userRepository.findByEmailIgnoreCase(email)
                .orElseThrow(() -> new AuthUnauthorizedException(
                        CODE_INVALID_CREDENTIALS, "Invalid email or password"
                ));

        if (!passwordEncoder.matches(request.password(), user.getPasswordHash())) {
            throw new AuthUnauthorizedException(CODE_INVALID_CREDENTIALS, "Invalid email or password");
        }

        if (user.getStatus() == UserStatus.BLOCKED) {
            throw new AccountBlockedException(CODE_ACCOUNT_BLOCKED, "Account is blocked");
        }

        return issueTokenPair(user, Instant.now(clock));
    }

    /**
     * Validates a refresh token, enforces non-blocked user status, atomically consumes the old
     * token to prevent concurrent reuse, and issues a rotated access/refresh token pair.
     */
    @Transactional
    public AuthResponse refresh(RefreshTokenRequest request) {
        Objects.requireNonNull(request, "request must not be null");

        Instant now = Instant.now(clock);
        String tokenHash = tokenService.hashRefreshToken(request.refreshToken());

        RefreshTokenEntity existing = refreshTokenRepository.findByTokenHash(tokenHash)
                .orElseThrow(() -> new AuthUnauthorizedException(CODE_INVALID_TOKEN, "Invalid refresh token"));

        if (existing.getRevokedAt() != null) {
            throw new AuthUnauthorizedException(CODE_TOKEN_REVOKED, "Refresh token has been revoked");
        }
        if (!existing.getExpiresAt().isAfter(now)) {
            throw new AuthUnauthorizedException(CODE_TOKEN_EXPIRED, "Refresh token has expired");
        }

        UserEntity user = userRepository.findById(existing.getUserId())
                .orElseThrow(() -> new AuthUnauthorizedException(CODE_INVALID_TOKEN, "Invalid refresh token"));

        if (user.getStatus() == UserStatus.BLOCKED) {
            throw new AccountBlockedException(CODE_ACCOUNT_BLOCKED, "Account is blocked");
        }

        int consumed = refreshTokenRepository.consumeActiveToken(tokenHash, now);
        if (consumed == 0) {
            throw new AuthUnauthorizedException(
                    CODE_TOKEN_REVOKED, "Refresh token has already been used or revoked"
            );
        }

        return issueTokenPair(user, now);
    }

    /**
     * Revokes the authenticated caller's refresh token (or all active refresh tokens if no specific
     * token was supplied). Access-token blacklisting in Redis is handled in C-06.
     */
    @Transactional
    public LogoutResponse logout(UUID authenticatedUserId, LogoutRequest request) {
        Objects.requireNonNull(authenticatedUserId, "authenticatedUserId must not be null");

        Instant now = Instant.now(clock);
        if (request != null && request.refreshToken() != null && !request.refreshToken().isBlank()) {
            String tokenHash = tokenService.hashRefreshToken(request.refreshToken());
            refreshTokenRepository.findByTokenHash(tokenHash).ifPresent(token -> {
                if (!token.getUserId().equals(authenticatedUserId)) {
                    throw new AccessDeniedException("Cannot revoke another user's refresh token");
                }
            });
            refreshTokenRepository.revokeActiveTokenByUser(tokenHash, authenticatedUserId, now);
        } else {
            refreshTokenRepository.revokeAllActiveByUserId(authenticatedUserId, now);
        }

        return new LogoutResponse("Logged out", now);
    }

    @Transactional(readOnly = true)
    public PublicKeyResponse getPublicKey() {
        return tokenService.getPublicKey();
    }

    private AuthResponse issueTokenPair(UserEntity user, Instant now) {
        String rawRefreshToken = tokenService.generateRefreshToken();
        String refreshTokenHash = tokenService.hashRefreshToken(rawRefreshToken);

        RefreshTokenEntity refreshEntity = new RefreshTokenEntity();
        refreshEntity.setUserId(user.getId());
        refreshEntity.setTokenHash(refreshTokenHash);
        refreshEntity.setCreatedAt(now);
        refreshEntity.setExpiresAt(now.plus(tokenService.getRefreshTokenTtl()));
        refreshTokenRepository.saveAndFlush(refreshEntity);

        String accessToken = tokenService.issueAccessToken(user, now);
        return new AuthResponse(
                accessToken,
                rawRefreshToken,
                TOKEN_TYPE_BEARER,
                tokenService.getAccessTokenExpiresInSeconds(),
                UserSummaryDto.from(user)
        );
    }

    private static String normalizeEmail(String email) {
        return email.trim().toLowerCase(Locale.ROOT);
    }

    private static String normalizeOptional(String value) {
        return (value == null || value.isBlank()) ? null : value.trim();
    }
}

