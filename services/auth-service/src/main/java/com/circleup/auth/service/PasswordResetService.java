package com.circleup.auth.service;

import com.circleup.auth.config.PasswordResetProperties;
import com.circleup.auth.dto.MessageResponse;
import com.circleup.auth.dto.ResetPasswordRequest;
import com.circleup.auth.entity.AuthAuditLogEntity;
import com.circleup.auth.entity.PasswordResetTokenEntity;
import com.circleup.auth.entity.UserEntity;
import com.circleup.auth.entity.UserStatus;
import com.circleup.auth.exception.AuthRuleViolationException;
import com.circleup.auth.repository.AuthAuditLogRepository;
import com.circleup.auth.repository.PasswordResetTokenRepository;
import com.circleup.auth.repository.RefreshTokenRepository;
import com.circleup.auth.repository.UserRepository;
import jakarta.annotation.PreDestroy;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * "Forgot password": e-mails a link that works once, and sets a new password for whoever holds it.
 *
 * <p>Asking for a link never tells whether the address has an account. The answer is always the same,
 * and the lookup and the e-mail happen after it is given, so its timing says nothing either.
 */
@Service
public class PasswordResetService {

    public static final String CODE_INVALID_OR_EXPIRED_TOKEN = "INVALID_OR_EXPIRED_TOKEN";
    public static final String CODE_TOO_MANY_REQUESTS = "TOO_MANY_REQUESTS";
    public static final String CODE_FEATURE_DISABLED = "FEATURE_DISABLED";
    public static final String ACTION_PASSWORD_RESET = "PASSWORD_RESET";
    public static final String FORGOT_MESSAGE =
            "If an account exists for that email, we've sent a reset link. Check your inbox.";

    private static final Logger log = LoggerFactory.getLogger(PasswordResetService.class);
    private static final int TOKEN_BYTES = 32;
    private static final int BCRYPT_MAX_BYTES = 72;

    private final UserRepository users;
    private final PasswordResetTokenRepository resetTokens;
    private final RefreshTokenRepository refreshTokens;
    private final AuthAuditLogRepository auditLog;
    private final AuthRedisSecurityStore redisSecurityStore;
    private final UserProfileCache userProfileCache;
    private final PasswordEncoder passwordEncoder;
    private final PasswordResetMailer mailer;
    private final PasswordResetProperties properties;
    private final TransactionTemplate transaction;
    private final Clock clock;
    private final SecureRandom secureRandom;
    private final boolean enabled;
    private final ThreadPoolExecutor background;

    public PasswordResetService(
            UserRepository users,
            PasswordResetTokenRepository resetTokens,
            RefreshTokenRepository refreshTokens,
            AuthAuditLogRepository auditLog,
            AuthRedisSecurityStore redisSecurityStore,
            UserProfileCache userProfileCache,
            PasswordEncoder passwordEncoder,
            PasswordResetMailer mailer,
            PasswordResetProperties properties,
            PlatformTransactionManager transactionManager,
            Clock clock,
            SecureRandom secureRandom,
            @Value("${FEATURE_PASSWORD_RESET:true}") boolean enabled
    ) {
        this.users = users;
        this.resetTokens = resetTokens;
        this.refreshTokens = refreshTokens;
        this.auditLog = auditLog;
        this.redisSecurityStore = redisSecurityStore;
        this.userProfileCache = userProfileCache;
        this.passwordEncoder = passwordEncoder;
        this.mailer = mailer;
        this.properties = properties;
        this.transaction = new TransactionTemplate(transactionManager);
        this.clock = clock;
        this.secureRandom = secureRandom;
        this.enabled = enabled;
        this.background = new ThreadPoolExecutor(2, 2, 30, TimeUnit.SECONDS, new ArrayBlockingQueue<>(200),
                Thread.ofPlatform().name("password-reset-", 0).factory());
        this.background.allowCoreThreadTimeOut(true);
    }

    /** Counts the request, then does the rest in the background. */
    public MessageResponse requestReset(String email, String clientIp) {
        requireEnabled();
        String normalizedEmail = email.trim().toLowerCase(Locale.ROOT);
        // The address comes second, so a blocked device cannot use up somebody else's requests.
        if (!redisSecurityStore.allowPasswordReset("ip:" + clientIp, properties.maxPerIp(), properties.rateWindow())
                || !redisSecurityStore.allowPasswordReset(
                        "email:" + sha256(normalizedEmail), properties.maxPerEmail(), properties.rateWindow())) {
            throw new AuthRuleViolationException(HttpStatus.TOO_MANY_REQUESTS, CODE_TOO_MANY_REQUESTS,
                    "Too many reset requests. Try again in " + properties.rateWindow().toMinutes() + " minutes.");
        }
        try {
            background.execute(() -> issueLink(normalizedEmail));
        } catch (RejectedExecutionException ex) {
            log.error("password reset request dropped: too many are waiting");
        }
        return new MessageResponse(FORGOT_MESSAGE, Instant.now(clock));
    }

    private void issueLink(String normalizedEmail) {
        try {
            String token = newToken();
            UserEntity user = transaction.execute(status -> storeToken(normalizedEmail, token));
            if (user != null) {
                mailer.send(user.getId(), user.getName(), user.getEmail(), user.isHasPassword(), token);
            }
        } catch (RuntimeException ex) {
            log.error("password reset link could not be made", ex);
        }
    }

    private UserEntity storeToken(String normalizedEmail, String token) {
        // The row lock keeps two requests at once from leaving two working links.
        UserEntity user = users.findForLogin(normalizedEmail).orElse(null);
        if (user == null || user.getStatus() == UserStatus.BLOCKED) {
            return null;
        }
        Instant now = Instant.now(clock);
        resetTokens.invalidateUnusedByUserId(user.getId(), now);
        resetTokens.saveAndFlush(new PasswordResetTokenEntity(
                user.getId(), sha256(token), now, now.plus(properties.tokenTtl())));
        return user;
    }

    /** Sets the new password and signs the user out everywhere. */
    public MessageResponse resetPassword(ResetPasswordRequest request) {
        requireEnabled();
        if (request.newPassword().getBytes(StandardCharsets.UTF_8).length > BCRYPT_MAX_BYTES) {
            throw new IllegalArgumentException("New password exceeds the BCrypt limit of 72 UTF-8 bytes");
        }
        UserEntity user = transaction.execute(status -> applyReset(request));
        // The owner proved who they are, so failed sign-ins before this no longer count.
        redisSecurityStore.clearFailedLoginAttempts(user.getEmail().toLowerCase(Locale.ROOT));
        log.info("password reset ok userId={}", user.getId());
        return new MessageResponse("Password updated. Please sign in.", Instant.now(clock));
    }

    private UserEntity applyReset(ResetPasswordRequest request) {
        Instant now = Instant.now(clock);
        String tokenHash = sha256(request.token().trim());
        if (resetTokens.consume(tokenHash, now) != 1) {
            throw invalidToken();
        }
        PasswordResetTokenEntity token = resetTokens.findByTokenHash(tokenHash)
                .orElseThrow(PasswordResetService::invalidToken);
        UserEntity user = users.findByIdForUpdate(token.getUserId()).orElseThrow(PasswordResetService::invalidToken);
        // A password change or a block after the link was sent also ends the link.
        boolean outdated = user.getTokensValidAfter() != null
                && user.getTokensValidAfter().isAfter(token.getCreatedAt());
        if (user.getStatus() == UserStatus.BLOCKED || outdated) {
            throw invalidToken();
        }

        UUID userId = user.getId();
        user.setPasswordHash(passwordEncoder.encode(request.newPassword()));
        user.setHasPassword(true);
        advanceSessionEpoch(user, now);
        user.setUpdatedAt(now);
        UserEntity saved = users.saveAndFlush(user);
        refreshTokens.revokeAllActiveByUserId(userId, now);
        resetTokens.invalidateUnusedByUserId(userId, now);

        AuthAuditLogEntity entry = new AuthAuditLogEntity();
        entry.setActorId(userId);
        entry.setAction(ACTION_PASSWORD_RESET);
        entry.setTargetScope("USER");
        entry.setTargetScopeId(userId.toString());
        entry.setNewValue("{\"password\":\"reset by e-mail link\"}");
        entry.setCreatedAt(now);
        auditLog.saveAndFlush(entry);

        userProfileCache.evictAfterCommit(userId);
        return saved;
    }

    // PostgreSQL stores microseconds. Even two revocations in one clock tick must differ.
    private static void advanceSessionEpoch(UserEntity user, Instant now) {
        Instant next = now.truncatedTo(ChronoUnit.MICROS);
        Instant previous = user.getTokensValidAfter();
        user.setTokensValidAfter(previous != null && !next.isAfter(previous) ? previous.plusNanos(1000) : next);
    }

    private void requireEnabled() {
        if (!enabled) {
            throw new AuthRuleViolationException(
                    HttpStatus.FORBIDDEN, CODE_FEATURE_DISABLED, "Password reset is turned off");
        }
    }

    private static AuthRuleViolationException invalidToken() {
        return new AuthRuleViolationException(HttpStatus.BAD_REQUEST, CODE_INVALID_OR_EXPIRED_TOKEN,
                "This reset link is invalid or has expired");
    }

    private String newToken() {
        byte[] bytes = new byte[TOKEN_BYTES];
        secureRandom.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    static String sha256(String value) {
        try {
            return HexFormat.of().formatHex(
                    MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 MessageDigest unavailable", ex);
        }
    }

    /** Lets the e-mails already accepted go out before the service stops. */
    @PreDestroy
    void shutdown() throws InterruptedException {
        background.shutdown();
        if (!background.awaitTermination(10, TimeUnit.SECONDS)) {
            log.warn("password reset e-mails were still waiting at shutdown");
        }
    }
}
