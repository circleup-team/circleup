package com.circleup.auth.service;

import com.circleup.auth.dto.AuthResponse;
import com.circleup.auth.dto.LoginRequest;
import com.circleup.auth.dto.LogoutRequest;
import com.circleup.auth.dto.LogoutResponse;
import com.circleup.auth.dto.PublicKeyResponse;
import com.circleup.auth.dto.RefreshTokenRequest;
import com.circleup.auth.dto.RegisterRequest;
import com.circleup.auth.dto.UserSummaryDto;
import com.circleup.auth.dto.VerifiedUserDto;
import com.circleup.auth.entity.RefreshTokenEntity;
import com.circleup.auth.entity.UserEntity;
import com.circleup.auth.entity.UserRole;
import com.circleup.auth.entity.UserStatus;
import com.circleup.auth.exception.AccountBlockedException;
import com.circleup.auth.exception.AccountLockedException;
import com.circleup.auth.exception.AuthConflictException;
import com.circleup.auth.exception.AuthUnauthorizedException;
import com.circleup.auth.repository.RefreshTokenRepository;
import com.circleup.auth.repository.UserRepository;
import com.circleup.auth.rules.AuthRuleService;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.util.Locale;
import java.util.Objects;
import java.util.UUID;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Core Auth Service handling registration, credential verification with login lockout,
 * refresh-token rotation, logout (refresh revocation + Redis access-token blacklisting),
 * and forward-auth JWT verification ({@code /api/v1/auth/verify}).
 */
@Service
public class AuthService {

    public static final String CODE_DUPLICATE_EMAIL = "DUPLICATE_EMAIL";
    public static final String CODE_DUPLICATE_PHONE = "DUPLICATE_PHONE";
    public static final String CODE_INVALID_CREDENTIALS = "INVALID_CREDENTIALS";
    public static final String CODE_ACCOUNT_BLOCKED = "ACCOUNT_BLOCKED";
    public static final String CODE_ACCOUNT_LOCKED = "ACCOUNT_LOCKED";
    public static final String CODE_INVALID_TOKEN = "INVALID_TOKEN";
    public static final String CODE_TOKEN_EXPIRED = "TOKEN_EXPIRED";
    public static final String CODE_TOKEN_REVOKED = "TOKEN_REVOKED";

    private static final String TOKEN_TYPE_BEARER = "Bearer";

    private final UserRepository userRepository;
    private final RefreshTokenRepository refreshTokenRepository;
    private final AuthRuleService authRuleService;
    private final PasswordEncoder passwordEncoder;
    private final TokenService tokenService;
    private final JwtDecoder jwtDecoder;
    private final AuthRedisSecurityStore redisSecurityStore;
    private final UserSessionService userSessions;
    private final Clock clock;

    public AuthService(
            UserRepository userRepository,
            RefreshTokenRepository refreshTokenRepository,
            AuthRuleService authRuleService,
            PasswordEncoder passwordEncoder,
            TokenService tokenService,
            JwtDecoder jwtDecoder,
            AuthRedisSecurityStore redisSecurityStore,
            UserSessionService userSessions,
            Clock clock
    ) {
        this.userRepository = Objects.requireNonNull(userRepository, "userRepository must not be null");
        this.refreshTokenRepository = Objects.requireNonNull(
                refreshTokenRepository, "refreshTokenRepository must not be null");
        this.authRuleService = Objects.requireNonNull(authRuleService, "authRuleService must not be null");
        this.passwordEncoder = Objects.requireNonNull(passwordEncoder, "passwordEncoder must not be null");
        this.tokenService = Objects.requireNonNull(tokenService, "tokenService must not be null");
        this.jwtDecoder = Objects.requireNonNull(jwtDecoder, "jwtDecoder must not be null");
        this.redisSecurityStore = Objects.requireNonNull(
                redisSecurityStore, "redisSecurityStore must not be null");
        this.userSessions = Objects.requireNonNull(userSessions, "userSessions must not be null");
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
    }

    /**
     * Registers a new {@code USER}/{@code ACTIVE} account after enforcing scoped {@code R-AUTH-1}
     * and {@code R-AUTH-2} rules and hashing the password with BCrypt.
     */
    @Transactional
    public AuthResponse register(RegisterRequest request, String userAgent) {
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
        return issueTokenPair(savedUser, userAgent, now);
    }

    @Transactional
    public AuthResponse register(RegisterRequest request) {
        return register(request, null);
    }

    /**
     * Authenticates email and password via BCrypt, enforces 5-failure 15-minute lockout in Redis,
     * and rejects {@code BLOCKED} accounts with 403.
     */
    @Transactional
    public AuthResponse login(LoginRequest request, String userAgent) {
        Objects.requireNonNull(request, "request must not be null");

        String email = normalizeEmail(request.email());
        if (redisSecurityStore.isLoginLocked(email)) {
            throw new AccountLockedException(
                    CODE_ACCOUNT_LOCKED,
                    "Too many failed login attempts. Account is locked for 15 minutes."
            );
        }

        UserEntity user = userRepository.findForLogin(email).orElse(null);
        if (user == null || !passwordEncoder.matches(request.password(), user.getPasswordHash())) {
            long attempts = redisSecurityStore.recordFailedLoginAttempt(email);
            if (attempts >= AuthRedisSecurityStore.MAX_FAILED_ATTEMPTS) {
                throw new AccountLockedException(
                        CODE_ACCOUNT_LOCKED,
                        "Too many failed login attempts. Account is locked for 15 minutes."
                );
            }
            throw new AuthUnauthorizedException(CODE_INVALID_CREDENTIALS, "Invalid email or password");
        }

        redisSecurityStore.clearFailedLoginAttempts(email);

        if (user.getStatus() == UserStatus.BLOCKED) {
            throw new AccountBlockedException(CODE_ACCOUNT_BLOCKED, "Account is blocked");
        }

        Instant now = Instant.now(clock);
        return issueTokenPair(user, userAgent, now);
    }

    @Transactional
    public AuthResponse login(LoginRequest request) {
        return login(request, null);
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

        UserEntity user = userRepository.findByIdForUpdate(existing.getUserId())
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

        UUID sessionId = existing.getSessionId();
        if (sessionId == null) {
            sessionId = userSessions.start(user.getId(), null, now); // Signed in before sessions were kept.
        } else {
            userSessions.markUsed(sessionId, now);
        }
        return issueTokenPair(user, sessionId, now);
    }

    /**
     * Revokes the authenticated caller's refresh token(s) and blacklists the access token {@code jti}
     * in Redis for its remaining validity when an {@code Authorization: Bearer} header is provided.
     */
    @Transactional
    public LogoutResponse logout(UUID authenticatedUserId, String authorizationHeader, LogoutRequest request) {
        Objects.requireNonNull(authenticatedUserId, "authenticatedUserId must not be null");

        Instant now = Instant.now(clock);
        String bearerToken = extractBearerToken(authorizationHeader);
        if (bearerToken != null) {
            Jwt decoded;
            try {
                decoded = jwtDecoder.decode(bearerToken);
            } catch (JwtException ex) {
                throw new AuthUnauthorizedException(CODE_INVALID_TOKEN, "Invalid or expired access token");
            }
            if (!authenticatedUserId.toString().equals(decoded.getSubject())) {
                throw new AccessDeniedException("Access token subject does not match authenticated user");
            }
            redisSecurityStore.blacklistAccessToken(decoded.getId(), decoded.getExpiresAt(), now);
        }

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

    @Transactional
    public LogoutResponse logout(UUID authenticatedUserId, LogoutRequest request) {
        return logout(authenticatedUserId, null, request);
    }

    /**
     * Verifies an access JWT for APISIX forward-auth: validates RS256 signature and expiry,
     * checks Redis {@code auth:blacklist:{jti}} and {@code auth:session-ended:{sid}}, enforces live non-{@code BLOCKED} user status,
     * and returns verified {@code X-User-*} identity fields.
     */
    @Transactional(readOnly = true)
    public VerifiedUserDto verifyToken(
            String authorizationHeader,
            String secWebSocketProtocol,
            String forwardedUri
    ) {
        String rawToken = resolveVerificationToken(authorizationHeader, secWebSocketProtocol, forwardedUri);
        if (rawToken == null) {
            throw new AuthUnauthorizedException(CODE_INVALID_TOKEN, "Missing bearer token");
        }

        Jwt decoded;
        try {
            decoded = jwtDecoder.decode(rawToken);
        } catch (JwtException ex) {
            throw new AuthUnauthorizedException(CODE_INVALID_TOKEN, "Invalid or expired access token");
        }

        String jti = decoded.getId();
        if (jti == null || jti.isBlank()) {
            throw new AuthUnauthorizedException(CODE_INVALID_TOKEN, "Token missing jti claim");
        }
        if (redisSecurityStore.isAccessTokenBlacklisted(jti)
                || redisSecurityStore.isSessionEnded(decoded.getClaimAsString(TokenService.CLAIM_SESSION))) {
            throw new AuthUnauthorizedException(CODE_TOKEN_REVOKED, "Access token has been revoked");
        }

        final UUID userId;
        try {
            userId = UUID.fromString(decoded.getSubject());
        } catch (IllegalArgumentException | NullPointerException ex) {
            throw new AuthUnauthorizedException(CODE_INVALID_TOKEN, "Token has invalid subject");
        }

        UserEntity user = userRepository.findById(userId)
                .orElseThrow(() -> new AuthUnauthorizedException(CODE_INVALID_TOKEN, "User no longer exists"));

        if (user.getStatus() == UserStatus.BLOCKED) {
            throw new AccountBlockedException(CODE_ACCOUNT_BLOCKED, "Account is blocked");
        }
        Instant issuedAt = decoded.getIssuedAt();
        if (issuedAt == null || (user.getTokensValidAfter() != null
                && !user.getTokensValidAfter().toString().equals(decoded.getClaimAsString("sessionEpoch")))) {
            throw new AuthUnauthorizedException(CODE_TOKEN_REVOKED, "Access token has been revoked");
        }

        return new VerifiedUserDto(
                user.getId(),
                user.getRole().name(),
                user.getRegion(),
                normalizeOptional(user.getOrgId())
        );
    }

    @Transactional(readOnly = true)
    public PublicKeyResponse getPublicKey() {
        return tokenService.getPublicKey();
    }

    /** Signs {@code user} in on a new session; also used by Google sign-in. */
    AuthResponse issueTokenPair(UserEntity user, String userAgent, Instant now) {
        return issueTokenPair(user, userSessions.start(user.getId(), userAgent, now), now);
    }

    private AuthResponse issueTokenPair(UserEntity user, UUID sessionId, Instant now) {
        String rawRefreshToken = tokenService.generateRefreshToken();
        String refreshTokenHash = tokenService.hashRefreshToken(rawRefreshToken);

        RefreshTokenEntity refreshEntity = new RefreshTokenEntity();
        refreshEntity.setUserId(user.getId());
        refreshEntity.setSessionId(sessionId);
        refreshEntity.setTokenHash(refreshTokenHash);
        refreshEntity.setCreatedAt(now);
        refreshEntity.setExpiresAt(now.plus(tokenService.getRefreshTokenTtl()));
        refreshTokenRepository.saveAndFlush(refreshEntity);

        String accessToken = tokenService.issueAccessToken(user, now, sessionId);
        return new AuthResponse(
                accessToken,
                rawRefreshToken,
                TOKEN_TYPE_BEARER,
                tokenService.getAccessTokenExpiresInSeconds(),
                UserSummaryDto.from(user)
        );
    }

    private static String resolveVerificationToken(
            String authorizationHeader,
            String secWebSocketProtocol,
            String forwardedUri
    ) {
        String bearer = extractBearerToken(authorizationHeader);
        if (bearer != null) {
            return bearer;
        }
        String wsToken = extractWebSocketProtocolToken(secWebSocketProtocol);
        if (wsToken != null) {
            return wsToken;
        }
        return extractQueryToken(forwardedUri);
    }

    static String extractBearerToken(String authorizationHeader) {
        if (authorizationHeader == null || authorizationHeader.isBlank()) {
            return null;
        }
        String trimmed = authorizationHeader.trim();
        if (trimmed.length() > 7 && trimmed.regionMatches(true, 0, "Bearer ", 0, 7)) {
            String candidate = trimmed.substring(7).trim();
            return candidate.isEmpty() ? null : candidate;
        }
        return null;
    }

    private static String extractWebSocketProtocolToken(String secWebSocketProtocol) {
        if (secWebSocketProtocol == null || secWebSocketProtocol.isBlank()) {
            return null;
        }
        String[] parts = secWebSocketProtocol.split(",");
        for (int i = 0; i < parts.length; i++) {
            String part = parts[i].trim();
            if ("bearer".equalsIgnoreCase(part) && i + 1 < parts.length) {
                String candidate = parts[i + 1].trim();
                return candidate.isEmpty() ? null : candidate;
            }
            if (part.regionMatches(true, 0, "bearer.", 0, 7) && part.length() > 7) {
                return part.substring(7).trim();
            }
        }
        return null;
    }

    private static String extractQueryToken(String forwardedUri) {
        if (forwardedUri == null || forwardedUri.isBlank()) {
            return null;
        }
        int qIdx = forwardedUri.indexOf('?');
        if (qIdx < 0 || qIdx == forwardedUri.length() - 1) {
            return null;
        }
        String query = forwardedUri.substring(qIdx + 1);
        for (String param : query.split("&")) {
            int eqIdx = param.indexOf('=');
            if (eqIdx > 0 && "token".equals(param.substring(0, eqIdx))) {
                String decoded = URLDecoder.decode(param.substring(eqIdx + 1), StandardCharsets.UTF_8).trim();
                return decoded.isEmpty() ? null : decoded;
            }
        }
        return null;
    }

    private static String normalizeEmail(String email) {
        return email.trim().toLowerCase(Locale.ROOT);
    }

    private static String normalizeOptional(String value) {
        return (value == null || value.isBlank()) ? null : value.trim();
    }
}
