package com.circleup.auth.service;

import com.circleup.auth.dto.ChangePasswordRequest;
import com.circleup.auth.dto.MessageResponse;
import com.circleup.auth.dto.PagedResponse;
import com.circleup.auth.dto.PublicUserProfileDto;
import com.circleup.auth.dto.UpdateProfileRequest;
import com.circleup.auth.dto.UpdateUserRoleRequest;
import com.circleup.auth.dto.UpdateUserStatusRequest;
import com.circleup.auth.dto.UserSummaryDto;
import com.circleup.auth.entity.AuthAuditLogEntity;
import com.circleup.auth.entity.UserEntity;
import com.circleup.auth.entity.UserRole;
import com.circleup.auth.entity.UserStatus;
import com.circleup.auth.exception.AuthConflictException;
import com.circleup.auth.exception.AuthNotFoundException;
import com.circleup.auth.exception.AuthUnauthorizedException;
import com.circleup.auth.repository.AuthAuditLogRepository;
import com.circleup.auth.repository.RefreshTokenRepository;
import com.circleup.auth.repository.UserRepository;
import com.circleup.proto.auth.v1.FindByEmailOrPhoneRequest;
import java.time.Clock;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

/**
 * Handles own-profile management, password changes, minimal public profile lookup, exact user
 * search, and admin user lifecycle management with Redis caching, audit logging, and session
 * revocation (Task C-08, FR-AUTH-06 to FR-AUTH-08).
 */
@Service
public class UserService {

    public static final String ACTION_USER_STATUS_UPDATED = "USER_STATUS_UPDATED";
    public static final String ACTION_USER_ROLE_UPDATED = "USER_ROLE_UPDATED";
    public static final String TARGET_SCOPE_USER = "USER";
    public static final String CODE_INVALID_CURRENT_PASSWORD = "INVALID_CURRENT_PASSWORD";

    private static final int MAX_PAGE_SIZE = 100;

    private final UserRepository userRepository;
    private final RefreshTokenRepository refreshTokenRepository;
    private final AuthAuditLogRepository auditLogRepository;
    private final AuthUserLookupService authUserLookupService;
    private final UserProfileCache userProfileCache;
    private final AuthRedisSecurityStore redisSecurityStore;
    private final PasswordEncoder passwordEncoder;
    private final JwtDecoder jwtDecoder;
    private final Clock clock;
    private final ObjectMapper objectMapper;

    public UserService(
            UserRepository userRepository,
            RefreshTokenRepository refreshTokenRepository,
            AuthAuditLogRepository auditLogRepository,
            AuthUserLookupService authUserLookupService,
            UserProfileCache userProfileCache,
            AuthRedisSecurityStore redisSecurityStore,
            PasswordEncoder passwordEncoder,
            JwtDecoder jwtDecoder,
            Clock clock
    ) {
        this.userRepository = Objects.requireNonNull(userRepository, "userRepository must not be null");
        this.refreshTokenRepository = Objects.requireNonNull(
                refreshTokenRepository, "refreshTokenRepository must not be null");
        this.auditLogRepository = Objects.requireNonNull(auditLogRepository, "auditLogRepository must not be null");
        this.authUserLookupService = Objects.requireNonNull(
                authUserLookupService, "authUserLookupService must not be null");
        this.userProfileCache = Objects.requireNonNull(userProfileCache, "userProfileCache must not be null");
        this.redisSecurityStore = Objects.requireNonNull(
                redisSecurityStore, "redisSecurityStore must not be null");
        this.passwordEncoder = Objects.requireNonNull(passwordEncoder, "passwordEncoder must not be null");
        this.jwtDecoder = Objects.requireNonNull(jwtDecoder, "jwtDecoder must not be null");
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
        this.objectMapper = JsonMapper.builder().build();
    }

    /**
     * Returns the authenticated user's profile, using {@code auth:user:{id}} Redis cache on hit.
     */
    @Transactional
    public UserSummaryDto getMyProfile(UUID authenticatedUserId) {
        Objects.requireNonNull(authenticatedUserId, "authenticatedUserId must not be null");
        Optional<UserSummaryDto> cached = userProfileCache.get(authenticatedUserId);
        if (cached.isPresent()) {
            return cached.get();
        }
        // Hold a shared row lock until the cache fill finishes so an update cannot evict first.
        UserEntity user = userRepository.findForCacheFill(authenticatedUserId)
                .orElseThrow(() -> new AuthNotFoundException("User not found"));
        UserSummaryDto summary = UserSummaryDto.from(user);
        userProfileCache.put(summary);
        return summary;
    }

    /**
     * Updates editable self-service profile fields ({@code name}, {@code email}, {@code phone},
     * {@code avatarUrl}) without permitting changes to immutable or privileged attributes.
     */
    @Transactional
    public UserSummaryDto updateMyProfile(UUID authenticatedUserId, UpdateProfileRequest request) {
        Objects.requireNonNull(authenticatedUserId, "authenticatedUserId must not be null");
        Objects.requireNonNull(request, "request must not be null");

        UserEntity user = userRepository.findByIdForUpdate(authenticatedUserId)
                .orElseThrow(() -> new AuthNotFoundException("User not found"));

        String normalizedEmail = request.email().trim().toLowerCase(Locale.ROOT);
        String trimmedPhone = request.phone().trim();
        String trimmedName = request.name().trim();
        String avatarUrl = normalizeOptional(request.avatarUrl());

        if (userRepository.existsByEmailIgnoreCaseAndIdNot(normalizedEmail, authenticatedUserId)) {
            throw new AuthConflictException(AuthService.CODE_DUPLICATE_EMAIL, "Email is already registered");
        }
        if (userRepository.existsByPhoneAndIdNot(trimmedPhone, authenticatedUserId)) {
            throw new AuthConflictException(AuthService.CODE_DUPLICATE_PHONE, "Phone number is already registered");
        }

        user.setName(trimmedName);
        user.setEmail(normalizedEmail);
        user.setPhone(trimmedPhone);
        user.setAvatarUrl(avatarUrl);
        user.setUpdatedAt(Instant.now(clock));

        UserEntity saved = userRepository.saveAndFlush(user);
        userProfileCache.evictAfterCommit(authenticatedUserId);
        return UserSummaryDto.from(saved);
    }

    /**
     * Verifies the current password, stores a BCrypt hash of the new password, revokes all active
     * refresh tokens, advances {@code tokens_valid_after}, and blacklists the caller's current
     * access token {@code jti} when an {@code Authorization: Bearer} header is present.
     */
    @Transactional
    public MessageResponse changePassword(
            UUID authenticatedUserId,
            String authorizationHeader,
            ChangePasswordRequest request
    ) {
        Objects.requireNonNull(authenticatedUserId, "authenticatedUserId must not be null");
        Objects.requireNonNull(request, "request must not be null");

        UserEntity user = userRepository.findByIdForUpdate(authenticatedUserId)
                .orElseThrow(() -> new AuthNotFoundException("User not found"));

        if (request.newPassword().getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 72) {
            throw new IllegalArgumentException("New password exceeds the BCrypt limit of 72 UTF-8 bytes");
        }
        if (!passwordEncoder.matches(request.currentPassword(), user.getPasswordHash())) {
            throw new AuthUnauthorizedException(
                    CODE_INVALID_CURRENT_PASSWORD,
                    "Current password is incorrect"
            );
        }
        if (passwordEncoder.matches(request.newPassword(), user.getPasswordHash())) {
            throw new IllegalArgumentException("New password must be different from the current password");
        }

        Instant now = Instant.now(clock);
        user.setPasswordHash(passwordEncoder.encode(request.newPassword()));
        advanceSessionEpoch(user, now);
        user.setUpdatedAt(now);
        userRepository.saveAndFlush(user);

        refreshTokenRepository.revokeAllActiveByUserId(authenticatedUserId, now);
        blacklistCallerAccessTokenIfPresent(authenticatedUserId, authorizationHeader, now);
        userProfileCache.evictAfterCommit(authenticatedUserId);

        return new MessageResponse("Password changed successfully; please sign in again", now);
    }

    /**
     * Returns a minimal public profile without private contact details or sensitive fields.
     */
    @Transactional(readOnly = true)
    public PublicUserProfileDto getPublicProfile(String rawUserId) {
        UserEntity user = authUserLookupService.getUser(parseCanonicalUuid(rawUserId).toString());
        return PublicUserProfileDto.from(user);
    }

    /**
     * Searches for a single user by exact normalized {@code email} or {@code phone}.
     * Requires exactly one identifier parameter to avoid ambiguous queries.
     */
    @Transactional(readOnly = true)
    public PublicUserProfileDto searchUser(String email, String phone) {
        boolean hasEmail = email != null && !email.isBlank();
        boolean hasPhone = phone != null && !phone.isBlank();
        if (hasEmail == hasPhone) {
            throw new IllegalArgumentException("Provide exactly one of 'email' or 'phone'");
        }

        FindByEmailOrPhoneRequest request = hasEmail
                ? FindByEmailOrPhoneRequest.newBuilder().setEmail(email).build()
                : FindByEmailOrPhoneRequest.newBuilder().setPhone(phone).build();
        UserEntity user = authUserLookupService.findByEmailOrPhone(request);
        return PublicUserProfileDto.from(user);
    }

    /**
     * Returns a paginated list of users for the admin portal with optional text search across
     * {@code name}, {@code email}, and {@code phone}.
     */
    @Transactional(readOnly = true)
    public PagedResponse<UserSummaryDto> listUsers(String query, int page, int size) {
        if (page < 0) {
            throw new IllegalArgumentException("page must be greater than or equal to 0");
        }
        if (size < 1 || size > MAX_PAGE_SIZE) {
            throw new IllegalArgumentException("size must be between 1 and " + MAX_PAGE_SIZE);
        }

        String normalizedQuery = normalizeOptional(query);
        PageRequest pageable = PageRequest.of(page, size, Sort.by(Sort.Direction.DESC, "createdAt", "id"));
        Page<UserEntity> result = userRepository.searchUsers(normalizedQuery, pageable);
        List<UserSummaryDto> items = result.getContent().stream()
                .map(UserSummaryDto::from)
                .toList();
        return new PagedResponse<>(items, result.getNumber(), result.getSize(), result.getTotalElements());
    }

    /**
     * Updates a user's {@code ACTIVE}/{@code BLOCKED} status (ADMIN only), revoking all active
     * sessions and previously issued access tokens when blocking, and recording an audit entry.
     */
    @Transactional
    public UserSummaryDto updateUserStatus(
            UUID actorId,
            String rawUserId,
            UpdateUserStatusRequest request
    ) {
        Objects.requireNonNull(actorId, "actorId must not be null");
        Objects.requireNonNull(request, "request must not be null");
        Objects.requireNonNull(request.status(), "status must not be null");

        requireActiveAdmin(actorId);
        UUID targetUserId = parseCanonicalUuid(rawUserId);
        UserEntity user = userRepository.findByIdForUpdate(targetUserId)
                .orElseThrow(() -> new AuthNotFoundException("User not found"));

        UserStatus previousStatus = user.getStatus();
        UserStatus nextStatus = request.status();
        Instant now = Instant.now(clock);

        if (previousStatus != nextStatus) {
            user.setStatus(nextStatus);
            user.setUpdatedAt(now);
            if (nextStatus == UserStatus.BLOCKED) {
                advanceSessionEpoch(user, now);
                refreshTokenRepository.revokeAllActiveByUserId(targetUserId, now);
            }
            user = userRepository.saveAndFlush(user);

            recordAuditLog(
                    actorId,
                    ACTION_USER_STATUS_UPDATED,
                    targetUserId,
                    serializeSingleField("status", previousStatus.name()),
                    serializeSingleField("status", nextStatus.name()),
                    now
            );
            userProfileCache.evictAfterCommit(targetUserId);
        }

        return UserSummaryDto.from(user);
    }

    /**
     * Updates a user's {@code USER}/{@code ADMIN} role (ADMIN only), revoking active sessions and
     * advancing {@code tokens_valid_after} on change so prior role tokens stop being accepted.
     */
    @Transactional
    public UserSummaryDto updateUserRole(
            UUID actorId,
            String rawUserId,
            UpdateUserRoleRequest request
    ) {
        Objects.requireNonNull(actorId, "actorId must not be null");
        Objects.requireNonNull(request, "request must not be null");
        Objects.requireNonNull(request.role(), "role must not be null");

        requireActiveAdmin(actorId);
        UUID targetUserId = parseCanonicalUuid(rawUserId);
        UserEntity user = userRepository.findByIdForUpdate(targetUserId)
                .orElseThrow(() -> new AuthNotFoundException("User not found"));

        UserRole previousRole = user.getRole();
        UserRole nextRole = request.role();
        Instant now = Instant.now(clock);

        if (previousRole != nextRole) {
            user.setRole(nextRole);
            advanceSessionEpoch(user, now);
            user.setUpdatedAt(now);
            user = userRepository.saveAndFlush(user);

            refreshTokenRepository.revokeAllActiveByUserId(targetUserId, now);
            recordAuditLog(
                    actorId,
                    ACTION_USER_ROLE_UPDATED,
                    targetUserId,
                    serializeSingleField("role", previousRole.name()),
                    serializeSingleField("role", nextRole.name()),
                    now
            );
            userProfileCache.evictAfterCommit(targetUserId);
        }

        return UserSummaryDto.from(user);
    }

    // PostgreSQL stores microseconds. Even two revocations in one clock tick must differ.
    private static void advanceSessionEpoch(UserEntity user, Instant now) {
        Instant next = now.truncatedTo(java.time.temporal.ChronoUnit.MICROS);
        Instant previous = user.getTokensValidAfter();
        user.setTokensValidAfter(previous != null && !next.isAfter(previous) ? previous.plusNanos(1000) : next);
    }

    private void requireActiveAdmin(UUID actorId) {
        userRepository.findById(actorId)
                .filter(actor -> actor.getRole() == UserRole.ADMIN && actor.getStatus() == UserStatus.ACTIVE)
                .orElseThrow(() -> new org.springframework.security.access.AccessDeniedException("Active admin required"));
    }

    private void blacklistCallerAccessTokenIfPresent(
            UUID authenticatedUserId,
            String authorizationHeader,
            Instant now
    ) {
        if (authorizationHeader == null || authorizationHeader.isBlank()) {
            return;
        }
        String trimmed = authorizationHeader.trim();
        if (trimmed.length() <= 7 || !trimmed.regionMatches(true, 0, "Bearer ", 0, 7)) {
            return;
        }
        String rawToken = trimmed.substring(7).trim();
        if (rawToken.isEmpty()) {
            return;
        }
        try {
            Jwt decoded = jwtDecoder.decode(rawToken);
            if (authenticatedUserId.toString().equals(decoded.getSubject())) {
                redisSecurityStore.blacklistAccessToken(decoded.getId(), decoded.getExpiresAt(), now);
            }
        } catch (JwtException ignored) {
            // Token is already invalid/expired; DB tokens_valid_after still revokes all prior tokens.
        }
    }

    private void recordAuditLog(
            UUID actorId,
            String action,
            UUID targetUserId,
            String oldValueJson,
            String newValueJson,
            Instant now
    ) {
        AuthAuditLogEntity entry = new AuthAuditLogEntity();
        entry.setActorId(actorId);
        entry.setAction(action);
        entry.setTargetScope(TARGET_SCOPE_USER);
        entry.setTargetScopeId(targetUserId.toString());
        entry.setOldValue(oldValueJson);
        entry.setNewValue(newValueJson);
        entry.setCreatedAt(now);
        auditLogRepository.saveAndFlush(entry);
    }

    private String serializeSingleField(String key, String value) {
        Map<String, String> state = new LinkedHashMap<>();
        state.put(key, value);
        return objectMapper.writeValueAsString(state);
    }

    private static UUID parseCanonicalUuid(String rawUserId) {
        if (rawUserId == null || rawUserId.isBlank()) {
            throw new IllegalArgumentException("userId must be a valid non-blank UUID");
        }
        String trimmed = rawUserId.trim();
        if (trimmed.length() != 36) {
            throw new IllegalArgumentException("userId must be a valid UUID");
        }
        try {
            UUID id = UUID.fromString(trimmed);
            if (!id.toString().equalsIgnoreCase(trimmed)) {
                throw new IllegalArgumentException("Noncanonical UUID");
            }
            return id;
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException("userId must be a valid UUID", ex);
        }
    }

    private static String normalizeOptional(String value) {
        return (value == null || value.isBlank()) ? null : value.trim();
    }
}
