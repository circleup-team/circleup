package com.circleup.auth.service;

import com.circleup.auth.dto.SessionDto;
import com.circleup.auth.entity.UserSessionEntity;
import com.circleup.auth.exception.AuthNotFoundException;
import com.circleup.auth.repository.RefreshTokenRepository;
import com.circleup.auth.repository.UserRepository;
import com.circleup.auth.repository.UserSessionRepository;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Where a user is signed in, and signing a device out. */
@Service
public class UserSessionService {

    private final UserSessionRepository sessions;
    private final RefreshTokenRepository refreshTokens;
    private final UserRepository users;
    private final AuthRedisSecurityStore redisSecurityStore;
    private final TokenService tokenService;
    private final JwtDecoder jwtDecoder;
    private final Clock clock;
    private final boolean enabled;

    public UserSessionService(
            UserSessionRepository sessions,
            RefreshTokenRepository refreshTokens,
            UserRepository users,
            AuthRedisSecurityStore redisSecurityStore,
            TokenService tokenService,
            JwtDecoder jwtDecoder,
            Clock clock,
            @Value("${FEATURE_ACTIVE_SESSIONS:true}") boolean enabled
    ) {
        this.sessions = sessions;
        this.refreshTokens = refreshTokens;
        this.users = users;
        this.redisSecurityStore = redisSecurityStore;
        this.tokenService = tokenService;
        this.jwtDecoder = jwtDecoder;
        this.clock = clock;
        this.enabled = enabled;
    }

    /** A new sign-in; part of the caller's transaction. */
    UUID start(UUID userId, String userAgent, Instant now) {
        String device = userAgent == null || userAgent.isBlank() ? null : userAgent.strip();
        if (device != null && device.length() > UserSessionEntity.MAX_USER_AGENT) {
            device = device.substring(0, UserSessionEntity.MAX_USER_AGENT);
        }
        UserSessionEntity session = new UserSessionEntity(userId, device, now);
        sessions.saveAndFlush(session);
        return session.getId();
    }

    void markUsed(UUID sessionId, Instant now) {
        sessions.markUsed(sessionId, now);
    }

    @Transactional(readOnly = true)
    public List<SessionDto> list(UUID userId, String authorizationHeader) {
        requireEnabled();
        UUID current = currentSession(authorizationHeader);
        return sessions.findActive(userId, Instant.now(clock)).stream()
                .map(session -> new SessionDto(session.getId(), session.getUserAgent(), session.getCreatedAt(),
                        session.getLastUsedAt(), session.getId().equals(current)))
                .toList();
    }

    /** Signs one device out: it can neither refresh nor use the access token it has. 404 if it is not the user's. */
    @Transactional
    public void end(UUID userId, UUID sessionId) {
        requireEnabled();
        Instant now = lock(userId);
        sessions.findActive(userId, now).stream()
                .filter(session -> session.getId().equals(sessionId))
                .findFirst()
                .orElseThrow(() -> new AuthNotFoundException("Session not found"));
        end(sessionId, now);
    }

    /** Signs out every device except the one asking. */
    @Transactional
    public void endOthers(UUID userId, String authorizationHeader) {
        requireEnabled();
        UUID current = currentSession(authorizationHeader);
        if (current == null) {
            // Without it this device would be signed out too.
            throw new IllegalArgumentException("Sign in again to sign out your other devices");
        }
        Instant now = lock(userId);
        sessions.findActive(userId, now).stream()
                .map(UserSessionEntity::getId)
                .filter(id -> !id.equals(current))
                .forEach(id -> end(id, now));
    }

    private void end(UUID sessionId, Instant now) {
        refreshTokens.revokeActiveBySessionId(sessionId, now);
        redisSecurityStore.endSession(sessionId, tokenService.getAccessTokenExpiresInSeconds());
    }

    /** The same lock as a refresh takes, so a refresh under way cannot issue a new token afterwards. */
    private Instant lock(UUID userId) {
        users.findByIdForUpdate(userId).orElseThrow(() -> new AuthNotFoundException("User not found"));
        return Instant.now(clock);
    }

    private UUID currentSession(String authorizationHeader) {
        String token = AuthService.extractBearerToken(authorizationHeader);
        if (token == null) {
            return null;
        }
        try {
            Jwt decoded = jwtDecoder.decode(token);
            String sessionId = decoded.getClaimAsString(TokenService.CLAIM_SESSION);
            return sessionId == null ? null : UUID.fromString(sessionId);
        } catch (JwtException | IllegalArgumentException ex) {
            return null;
        }
    }

    private void requireEnabled() {
        if (!enabled) {
            throw new AuthNotFoundException("Active sessions are switched off");
        }
    }
}
